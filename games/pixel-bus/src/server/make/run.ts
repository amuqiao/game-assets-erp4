// 出关编排根 `pixel_bus.level_make`（B2-0010 §1–§3，R35）的执行体：固定的流程骨架，组件按生效配置从登记表取。
//   step `admit`【冻结点】：准入（读画作、规格、取 N、合并、特征、车队、目标点）并冻结生效配置（组件名与版本、骨架
//           版本、难度模型与全部参数），完成后设检查点；之后的子 Job、挑选、兜底与报告只读这份值。
//   子 Job：每个候选一个 `level_build`（调用键 `build:<i>`），按波提交，每波至多 8 个，波边界判停。
//   子 Job：要精测的候选各一个 `level_measure`（`measure:<i>`）：本波快测到达目标点的候选，本波都没到时补本波快测
//           最好的一个（还不够产出数时）；候选用完仍不够产出数时按快测损失补测。
//   step `pick`：排序挑前 count 名（只排可挑的候选：构造成功、不违反硬约束、精测有读数且复核通过，Q10-5）。没有
//           可挑的：没有构造成功的候选时，全部是「基础关读数说不清」报 `PIXEL_BUS_READINGS_UNKNOWN`，否则报
//           `PIXEL_BUS_BASE_UNBUILDABLE`；有构造成功的，只因精测没有读数才不可挑时报 `PIXEL_BUS_READINGS_UNKNOWN`，
//           有违反硬约束的报 `PIXEL_BUS_CONSTRAINT_UNMET`。
//   step `fallback`：全部候选都没命中时照出最近候选，说明写进报告。
//   step `emit`：落件——关卡原件（读回自检）+ 属性 + 报告。
// 子 Job 的调用键与参数只由参数和种子决定：人工重试只重跑失败的那个子 Job，已成功的按调用键复用，结果与一次跑完相同。

import type { OrchestrationContext, ProducedItem, ProductionOutput, z } from "@erp4/sdk";
import { REPORT_MEDIA_TYPE } from "@erp4/sdk";
import { JOB_NAMESPACE } from "../../shared/game.ts";
import {
  DOCKS,
  type Level,
  levelFacts,
  levelJson,
  type MechLevel,
  PALETTE,
  productionAttributes,
  readLevel,
  STREAMS,
  specKeyTitle,
} from "../../shared/index.ts";
import { LevelBuildResult, type LevelMakeParams, LevelMeasureResult } from "../job-schemas.ts";
import { specOf } from "../spec.ts";
import { levelUsage, type Usage } from "../usage.ts";
import { type Admission, admitLevel } from "./admit.ts";
import { type EffectiveConfig, resolveMakeConfig } from "./config.ts";
import {
  type BuildRecord,
  isBuilt,
  type MeasuredRecord,
  type Measurement,
  missingReadings,
  preciseViolations,
  rankCandidates,
  topUpMeasures,
  usableMeasurements,
  waveMeasures,
} from "./pick.ts";
import { levelReport, type MakeRecord, type StopReason } from "./report.ts";
import { MECH_LEVEL_TITLE } from "./report-format.ts";
import { unreachableNote } from "./unreachable.ts";

export const LEVEL_BUILD = `${JOB_NAMESPACE}.level_build`;
export const LEVEL_MEASURE = `${JOB_NAMESPACE}.level_measure`;
/** 每波至多的候选数（常量，与线程数无关地在波边界判停，B2-0010 §4）。 */
export const WAVE_SIZE = 8;

export const buildKey = (index: number) => `build:${index}`;
export const measureKey = (index: number) => `measure:${index}`;

type Params = z.output<typeof LevelMakeParams>;

const PALETTE_HEX = PALETTE.map((p) => p.hex);

type AdmitStep =
  | {
      readonly ok: true;
      readonly admission: Admission;
      readonly artworkTitle: string;
      readonly usage: Usage;
      readonly config: EffectiveConfig;
    }
  | { readonly ok: false; readonly code: string; readonly detail: string };

interface Emitted {
  readonly attributes: Record<string, string | number | boolean | string[]>;
  readonly content: string;
  readonly report: string;
}

type EmitStep = { readonly ok: true; readonly items: Emitted[] } | { readonly ok: false; readonly detail: string };

const encoder = new TextEncoder();

export async function runLevelMake(ctx: OrchestrationContext<Params>, params: Params): Promise<ProductionOutput> {
  const seed = params.seed ?? ctx.seed();
  const root = BigInt(seed);
  const specInput = specOf(params.spec);

  // ① 准入。
  const admitted = await ctx.step("admit", async (): Promise<AdmitStep> => {
    const artwork = await ctx.readInput("artwork");
    const usage = levelUsage(artwork.attributes.usage as Usage, params.usage);
    if ("problem" in usage) return { ok: false, code: "PIXEL_BUS_USAGE_NOT_ALLOWED", detail: usage.problem };
    const outcome = admitLevel(artwork.content, specInput, root, params.mechanisms);
    if (!outcome.ok) return outcome;
    return {
      ok: true,
      admission: outcome.admission,
      artworkTitle: String(artwork.attributes.title),
      usage: usage.usage,
      config: resolveMakeConfig(outcome.admission.resolved, params.config),
    };
  });
  if (!admitted.ok) return ctx.fail(admitted.code, admitted.detail);
  const { admission, config } = admitted;
  const slack = admission.resolved.dockSlackMin;
  const candidateSeed = (i: number) => STREAMS.candidate(root, i).toString();
  const grid = { width: admission.artwork.width, height: admission.artwork.height, rows: admission.artwork.rows };

  const builds: BuildRecord[] = [];
  const measurements = new Map<number, Measurement>();
  const model = config.difficulty_model;
  const rank = () => rankCandidates(builds, measurements, admission.target, admission.resolved);
  const hits = () => rank().filter((r) => r.hit).length;

  const measure = async (indexes: readonly number[]): Promise<void> => {
    if (indexes.length === 0) return;
    for (const index of indexes) {
      const build = builds.find((b) => b.index === index);
      if (build === undefined || !isBuilt(build)) throw new Error(`level_make: candidate ${index} has no level`);
      await ctx.submitChild(
        measureKey(index),
        LEVEL_MEASURE,
        {
          index,
          grid,
          columns: build.columns,
          witness: build.witness,
          seed: candidateSeed(index),
          model: { name: model.name, version: model.version },
          ...(slack === null ? {} : { dock_limit: DOCKS - slack }),
        },
        { required: true },
      );
    }
    const keys = indexes.map(measureKey);
    const { children } = await ctx.awaitChildren(keys);
    for (const key of keys) {
      const result = LevelMeasureResult.parse(succeededResult(children, key));
      measurements.set(result.index, result);
    }
  };

  // ② 按波构造与精测。
  let stop: StopReason | null = null;
  for (let from = 0; from < params.candidates; from += WAVE_SIZE) {
    const indexes = Array.from({ length: Math.min(WAVE_SIZE, params.candidates - from) }, (_, k) => from + k);
    for (const index of indexes)
      await ctx.submitChild(
        buildKey(index),
        LEVEL_BUILD,
        {
          index,
          size: admission.size,
          spec: admission.spec,
          target: admission.target,
          grid,
          fleet: admission.fleet,
          candidate_seed: candidateSeed(index),
          model: { name: model.name, version: model.version, quick: model.games.quick, extra: model.games.extra },
          config: { stop: config.stop },
        },
        { required: true },
      );
    const keys = indexes.map(buildKey);
    const { children } = await ctx.awaitChildren(keys);
    const wave = keys.map((key) => {
      const build = LevelBuildResult.parse(succeededResult(children, key));
      if (!isBuilt(build) || admission.resolved.steps === null) return build;
      const pairs = new Set(build.columns.flat().flatMap((car) => (car.pair === undefined ? [] : [car.pair]))).size;
      const steps = build.columns.flat().length - pairs;
      const [min, max] = admission.resolved.steps;
      return steps >= min && steps <= max
        ? build
        : {
            ...build,
            violations: [...build.violations, `派车 ${steps} 步，不满足要求 ${min}–${max} 步`],
          };
    });
    builds.push(...wave);
    await measure(waveMeasures(wave, usableMeasurements(measurements, admission.resolved), params.count));
    await ctx.progress(builds.length, params.candidates);
    if (hits() >= params.count) {
      stop = { kind: "HITS", hits: hits(), built: builds.length };
      break;
    }
  }
  if (stop === null) {
    let extra = 0;
    for (let next = topUpMeasures(builds, measurements, params.count, admission.resolved); next.length > 0; ) {
      await measure(next);
      extra += next.length;
      next = topUpMeasures(builds, measurements, params.count, admission.resolved);
    }
    stop = { kind: "CANDIDATES_USED_UP", built: builds.length, extra };
  }

  // ③ 挑选。
  const ranked = rank();
  const picked = await ctx.step("pick", async () => ranked.slice(0, params.count).map((r) => r.build.index));
  if (picked.length === 0) {
    const built = builds.filter(isBuilt);
    if (built.length === 0)
      return builds.every((b) => b.status === "READINGS_UNKNOWN")
        ? ctx.fail("PIXEL_BUS_READINGS_UNKNOWN", unknownDetail(builds))
        : ctx.fail("PIXEL_BUS_BASE_UNBUILDABLE", unbuildableDetail(builds));
    const unread = missingReadings(builds, measurements);
    return unread.length === built.length
      ? ctx.fail("PIXEL_BUS_READINGS_UNKNOWN", unreadDetail(unread, measurements))
      : ctx.fail("PIXEL_BUS_CONSTRAINT_UNMET", constraintDetail(builds, measurements, admission.resolved));
  }

  // ④ 兜底（B2-0010 §3.2）：精测后全部候选都没命中，照出最近候选并写明。
  let unreachable: string | null = null;
  if (hits() === 0) {
    const first = ranked[0];
    if (first === undefined) throw new Error("level_make: picked candidates are not ranked");
    const nearest = first.measurement.readings.l2;
    unreachable = await ctx.step("fallback", async () =>
      unreachableNote({
        modelTitle: model.title,
        target: admission.target,
        tolerance: model.tolerance,
        interval: model.interval,
        nearest: nearest.wins / nearest.games,
      }),
    );
  }

  // ⑤ 落件。
  const record: MakeRecord = {
    admission,
    config,
    seed,
    candidateLimit: params.candidates,
    requestedCount: params.count,
    selectedCount: picked.length,
    builds,
    measurements,
    ranked,
    stop,
    unreachable,
  };
  const emitted = await ctx.step("emit", async (): Promise<EmitStep> => {
    const items: Emitted[] = [];
    for (const [rank, index] of picked.entries()) {
      const chosen = ranked.find((r) => r.build.index === index);
      if (chosen === undefined) throw new Error(`level_make: picked candidate ${index} is not ranked`);
      const level: Level = {
        artwork: admission.artwork,
        columns: chosen.build.columns,
        levelSeed: candidateSeed(index),
        witness: chosen.build.witness,
      };
      const content = levelJson(level);
      const read = readLevel(JSON.parse(content), PALETTE_HEX);
      if (!read.ok)
        return {
          ok: false,
          detail: `第 ${index} 号候选的关卡自检不过：${read.problems.map((p) => `${p.path}：${p.message}`).join("；")}`,
        };
      const facts = levelFacts(read.level);
      items.push({
        attributes: {
          title: levelTitle(admitted.artworkTitle, admission.specKey, admission.mechLevel),
          mech_level: admission.mechLevel,
          spec_key: admission.specKey,
          spec_digest: admission.specDigest,
          seed,
          usage: admitted.usage,
          ...facts,
          mechanisms: [...facts.mechanisms],
          // 只有教学规格的关才可能是教学构成（R51）；叠加机制少放到 1 个的关不算。
          teach_ok: facts.teach_ok && admission.mechLevel === "teach",
          teach_structure: facts.teach_ok,
          difficulty_model: model.name,
          difficulty_model_version: model.version,
          ...productionAttributes({
            colorsSource: admission.sourceColors,
            seatCap: admission.resolved.seatCap,
          }),
          ...readingAttributes(chosen.measurement),
          readings_exact: chosen.measurement.exact,
          spec_hit: chosen.hit,
        },
        content,
        report: JSON.stringify(levelReport(record, chosen, rank, facts, candidateSeed(index))),
      });
    }
    return { ok: true, items };
  });
  if (!emitted.ok) return ctx.fail("PRODUCTION_OUTPUT_INVALID", emitted.detail);
  return {
    items: emitted.items.map(
      (item): ProducedItem => ({
        attributes: item.attributes,
        content: { bytes: encoder.encode(item.content), media_type: "application/json" },
        report: { bytes: encoder.encode(item.report), media_type: REPORT_MEDIA_TYPE },
      }),
    ),
  };
}

/**
 * 关卡名称（B2-0003 §4，用户 2026-12-04「画作 · 规格 · 机制密度」）：「热气球 · 常规 · 中机制」；画作名是写画面时起的中文名，尺寸是属性，
 * 不进名称。没有机制不写机制密度（17×18 被去掉机制时按生效的机制密度判）。不带序号，同名的关靠短码区分。
 */
export function levelTitle(artwork: string, specKey: string, level: MechLevel): string {
  const parts = [artwork, specKeyTitle(specKey)];
  if (level !== "none") parts.push(MECH_LEVEL_TITLE[level]);
  return parts.join(" · ");
}

/**
 * 精测读数 → 关卡属性（B2-0003 §4）：主胜率保留原始比值与胜局、局数，其他胜率存三位小数；未知（null）的不写；L3 与信息代价只在深测写
 * （出关不深测）。诊断读数由报告直接读取精测结果。
 */
export function readingAttributes(measurement: MeasuredRecord): Record<string, number> {
  const out: Record<string, number> = {};
  const r = measurement.readings;
  const put = (name: string, value: number | null | undefined, digits?: number) => {
    if (value !== null && value !== undefined)
      out[name] = digits === undefined ? value : Math.round(value * 10 ** digits) / 10 ** digits;
  };
  const l2 = r.l2.wins / r.l2.games;
  put("win_rate", l2);
  put("win_wins", r.l2.wins);
  put("win_games", r.l2.games);
  put("l1_win_rate", r.l1.wins / r.l1.games, 3);
  put("fatal_share", r.fatal_share, 4);
  put("trap_depth", r.trap_depth);
  put("trap_depth_max", r.trap_depth_max);
  put("dock_pressure", r.dock_pressure);
  put("critical", r.critical);
  put("decisions", r.decisions);
  put("blind_steps", r.blind_steps);
  const deep = measurement.deep;
  if (deep !== null) {
    const l3 = deep.l3.wins / deep.l3.games;
    put("l3_win_rate", l3, 3);
    put("info_gap", deep.l3_full.wins / deep.l3_full.games - l3, 3);
  }
  return out;
}

/** 必需子 Job 等到时一定成功（失败由引擎记 `JOB_CHILD_FAILED` 结束本次尝试）；别的情形是缺陷。 */
function succeededResult(children: Readonly<Record<string, { state: string; result?: unknown }>>, key: string) {
  const child = children[key];
  if (child === undefined || child.state !== "SUCCEEDED")
    throw new Error(`level_make: required child ${key} ended ${child?.state ?? "without an outcome"}`);
  return child.result;
}

function unbuildableDetail(builds: readonly BuildRecord[]): string {
  const lines = builds.map((b) => (b.status === "BUILT" ? "" : `候选 ${b.index}：${b.detail}`)).filter(Boolean);
  return `${builds.length} 个候选都构造失败\n${lines.join("\n")}`;
}

function unknownDetail(builds: readonly BuildRecord[]): string {
  const lines = builds.map((b) => (b.status === "READINGS_UNKNOWN" ? `候选 ${b.index}：${b.detail}` : ""));
  return `${builds.length} 个候选的基础关快测读数都说不清\n${lines.filter(Boolean).join("\n")}`;
}

const NO_READINGS = {
  UNSOLVABLE: "精测未找到获胜解，没有读数",
  BUDGET_EXHAUSTED: "精测求解预算用完，没有读数",
} as const;

function noReadingNote(m: Measurement): string {
  if (m.status === "SOLVED") throw new Error(`level_make: candidate ${m.index} has readings`);
  return `${NO_READINGS[m.status]}（不可挑，Q10-5）`;
}

function unreadDetail(unread: readonly BuildRecord[], measurements: ReadonlyMap<number, Measurement>): string {
  const lines = unread.map((b) => {
    const m = measurements.get(b.index);
    if (m === undefined) throw new Error(`level_make: candidate ${b.index} was never measured`);
    return `候选 ${b.index}：${noReadingNote(m)}`;
  });
  return `${unread.length} 个构造成功的候选精测都没有读数\n${lines.join("\n")}`;
}

/** 有构造成功的候选、却没有可挑的：逐个写原因（违反哪条硬约束，或精测没有读数）。 */
function constraintDetail(
  builds: readonly BuildRecord[],
  measurements: ReadonlyMap<number, Measurement>,
  spec: Admission["resolved"],
): string {
  let unread = 0;
  const lines = builds.filter(isBuilt).map((b) => {
    const m = measurements.get(b.index);
    const all = [...b.violations, ...(m === undefined ? [] : preciseViolations(m, spec).map((v) => `精测：${v}`))];
    if (all.length === 0) {
      if (m === undefined) throw new Error(`level_make: eligible candidate ${b.index} was never measured`);
      all.push(noReadingNote(m));
      unread += 1;
    }
    return `候选 ${b.index}：${all.join("；")}`;
  });
  const what = unread === 0 ? "都违反硬约束" : "都不可挑（违反硬约束或精测没有读数）";
  return `${lines.length} 个构造成功的候选${what}\n${lines.join("\n")}`;
}
