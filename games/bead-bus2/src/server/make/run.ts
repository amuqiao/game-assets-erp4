// 出关编排根 `bead_bus2.level_make`（B2-0010 §1–§3，R35）的执行体：
//   step `admit`：准入（读画作、规格、取 N、合并、特征、车队、目标点、不可达判定），完成后设检查点。
//   子 Job：每个候选一个 `level_build`（调用键 `build:<i>`），按波提交，每波至多 8 个，波边界判停。
//   子 Job：要精测的候选各一个 `level_measure`（`measure:<i>`）：本波快档到达目标点的候选，本波都没到时补本波快档
//           最好的一个（还不够产出数时）；候选用完仍不够产出数时按快档损失补测。改用实验玩家时，本波构造合格的候选都精测。
//   step `pick`：排序挑前 count 名（只排构造成功且不违反硬约束的候选）。没有可挑的：全部候选都是「读数说不清」报
//           `BEAD_BUS2_READINGS_UNKNOWN`，否则全部构造失败报 `BEAD_BUS2_BASE_UNBUILDABLE`，有构造成功的报
//           `BEAD_BUS2_CONSTRAINT_UNMET`。
//   step `emit`：落件——关卡原件（读回自检）+ 属性 + 报告。
// 子 Job 的调用键与参数只由参数和种子决定：人工重试只重跑失败的那个子 Job，已成功的按调用键复用，结果与一次跑完相同。
import type { OrchestrationContext, ProducedItem, ProductionOutput, z } from "@erp4/sdk";
import { REPORT_MEDIA_TYPE } from "@erp4/sdk";
import {
  DOCKS,
  isOfficialPlayer,
  type Level,
  levelFacts,
  levelJson,
  PALETTE,
  productionAttributes,
  readLevel,
  STREAMS,
} from "../../shared/index.ts";
import { LevelBuildResult, type LevelMakeParams, LevelMeasureResult } from "../job-schemas.ts";
import { specOf } from "../spec.ts";
import { type Admission, admitLevel } from "./admit.ts";
import { experimentOf, type MakeConfig, resolveMakeConfig } from "./config.ts";
import {
  type BuildRecord,
  eligible,
  isBuilt,
  type Measurement,
  preciseViolations,
  rankCandidates,
  topUpMeasures,
  usableMeasurements,
  waveMeasures,
} from "./pick.ts";
import { levelReport, type MakeRecord, type StopReason } from "./report.ts";
import { decideUnreachable } from "./unreachable.ts";

export const LEVEL_BUILD = "bead_bus2.level_build";
export const LEVEL_MEASURE = "bead_bus2.level_measure";
/** 每波至多的候选数（常量，与线程数无关地在波边界判停，B2-0010 §4）。 */
export const WAVE_SIZE = 8;

export const buildKey = (index: number) => `build:${index}`;
export const measureKey = (index: number) => `measure:${index}`;

type Params = z.output<typeof LevelMakeParams>;

const PALETTE_HEX = PALETTE.map((p) => p.hex);

type AdmitStep =
  | { readonly ok: true; readonly admission: Admission; readonly artworkTitle: string; readonly config: MakeConfig }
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
  const effective =
    params.on_unreachable === undefined ? specInput : { ...specInput, on_unreachable: params.on_unreachable };

  // ① 准入。
  const admitted = await ctx.step("admit", async (): Promise<AdmitStep> => {
    const artwork = await ctx.readInput("artwork");
    const outcome = admitLevel(artwork.content, effective, root);
    if (!outcome.ok) return outcome;
    return {
      ok: true,
      admission: outcome.admission,
      artworkTitle: String(artwork.attributes.title),
      config: resolveMakeConfig(outcome.admission.size, params),
    };
  });
  if (!admitted.ok) return ctx.fail(admitted.code, admitted.detail);
  const { admission, config } = admitted;
  const slack = admission.resolved.dockSlackMin;
  const alternatePlayer = !isOfficialPlayer(config.player.config);
  const experiment = experimentOf(config);
  const candidateSeed = (i: number) => STREAMS.candidate(root, i).toString();
  const grid = { width: admission.artwork.width, height: admission.artwork.height, rows: admission.artwork.rows };

  const builds: BuildRecord[] = [];
  const measurements = new Map<number, Measurement>();
  const rank = () => rankCandidates(builds, measurements, admission.targets, admission.resolved, alternatePlayer);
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
          ...(slack === null ? {} : { dock_limit: DOCKS - slack }),
          official: { player: config.officialPlayer, games: config.officialGames },
          ...(experiment === undefined ? {} : { experiment }),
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
          targets: admission.targets,
          grid,
          fleet: admission.fleet,
          candidate_seed: candidateSeed(index),
          player: config.player,
          limits: config.limits,
        },
        { required: true },
      );
    const keys = indexes.map(buildKey);
    const { children } = await ctx.awaitChildren(keys);
    const wave = keys.map((key) => LevelBuildResult.parse(succeededResult(children, key)));
    builds.push(...wave);
    await measure(
      alternatePlayer
        ? wave.filter(eligible).map((b) => b.index)
        : waveMeasures(wave, usableMeasurements(measurements, admission.resolved), params.count),
    );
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
        ? ctx.fail("BEAD_BUS2_READINGS_UNKNOWN", unknownDetail(builds))
        : ctx.fail("BEAD_BUS2_BASE_UNBUILDABLE", unbuildableDetail(builds));
    if (alternatePlayer) {
      const unavailable = built
        .filter(eligible)
        .filter((b) => measurements.get(b.index)?.readings == null)
        .map((b) => `候选 ${b.index}：${measurements.get(b.index)?.status ?? "未精测"}`);
      if (unavailable.length > 0)
        return ctx.fail("BEAD_BUS2_READINGS_UNKNOWN", `没有可用于正式挑选的 L2 读数\n${unavailable.join("\n")}`);
    }
    return ctx.fail("BEAD_BUS2_CONSTRAINT_UNMET", constraintDetail(builds, measurements, admission.resolved));
  }

  // 不可达（B2-0010 §2）：精测后全部候选都没命中，按 `on_unreachable` 处理。
  let unreachable: string | null = null;
  if (hits() === 0) {
    const nearest = ranked[0]?.measurement?.readings?.l2 ?? null;
    const decision = decideUnreachable(admission.resolved.onUnreachable, {
      target: admission.targets.l2_win_rate,
      tolerance: admission.resolved.tolerance,
      interval: admission.resolved.target,
      nearest: nearest === null ? null : nearest.wins / nearest.games,
    });
    if (decision.action === "fail") return ctx.fail(decision.code, decision.detail);
    unreachable = decision.note;
  }

  // ④ 落件。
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
          title: `${admitted.artworkTitle}·${admission.resolved.key}·#${index}`,
          spec_key: admission.resolved.key,
          spec_digest: admission.specDigest,
          seed,
          ...facts,
          mechanisms: [...facts.mechanisms],
          ...productionAttributes({
            colorsSource: admission.sourceColors,
            seatCap: admission.resolved.seatCap,
            layout: chosen.build.layout,
          }),
          ...readingAttributes(chosen.measurement),
          readings_exact: chosen.measurement?.exact === true,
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
 * 精测读数 → 关卡属性（B2-0003 §4）：胜率存三位小数、比例存四位小数；未知（null）的不写；L3 与信息代价只在深测写
 * （出关不深测）。诊断读数由报告直接读取精测结果。
 */
export function readingAttributes(measurement: Measurement | null): Record<string, number> {
  const out: Record<string, number> = {};
  const r = measurement?.readings ?? null;
  if (r === null) return out;
  const put = (name: string, value: number | null | undefined, digits?: number) => {
    if (value !== null && value !== undefined)
      out[name] = digits === undefined ? value : Math.round(value * 10 ** digits) / 10 ** digits;
  };
  const l2 = r.l2.wins / r.l2.games;
  put("l2_win_rate", l2, 3);
  put("l2_games", r.l2.games);
  put("l1_win_rate", r.l1.wins / r.l1.games, 3);
  put("fatal_share", r.fatal_share, 4);
  put("trap_depth", r.trap_depth);
  put("trap_depth_max", r.trap_depth_max);
  put("dock_pressure", r.dock_pressure);
  put("critical", r.critical);
  put("decisions", r.decisions);
  put("blind_steps", r.blind_steps);
  const deep = measurement?.deep ?? null;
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
  return `${builds.length} 个候选的基础关快档读数都说不清\n${lines.filter(Boolean).join("\n")}`;
}

function constraintDetail(
  builds: readonly BuildRecord[],
  measurements: ReadonlyMap<number, Measurement>,
  spec: Admission["resolved"],
): string {
  const lines = builds.filter(isBuilt).map((b) => {
    const m = measurements.get(b.index);
    const all = [...b.violations, ...(m === undefined ? [] : preciseViolations(m, spec).map((v) => `精测：${v}`))];
    return `候选 ${b.index}：${all.join("；")}`;
  });
  return `${lines.length} 个构造成功的候选都违反硬约束\n${lines.join("\n")}`;
}
