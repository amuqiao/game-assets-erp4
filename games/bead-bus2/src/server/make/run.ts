// 出关编排根 `bead_bus2.level_make` 的执行体（B2-0006 §2–§4）：
//   ① admit（根步骤）：目标档位核对、画作按关序的曲线行再准入、派生每个可行车数的车队；
//   ② 按波推进：每波 4 个 search 子 Job × 2 个种子；本波便宜档命中的候选各一个 measure 子 Job；精测命中数够了就在
//      波边界停；种子用完仍不够时，按便宜档距离从近到远补测，直到有精测读数的候选够产出数；
//   ③ pick（根步骤）：只按精测读数判命中，排序挑前 count 名；
//   ④ 落件：关卡原件（读取器自检）+ 属性 + 报告。
// 子 Job 的调用键 `search:<b>`、`measure:<i>` 与参数只由参数和种子决定：人工重试时已成功的子 Job 按调用键复用。
import type { OrchestrationContext, ProducedItem, ProductionOutput, z } from "@erp4/sdk";
import { REPORT_MEDIA_TYPE } from "@erp4/sdk";
import { curveRowAtPosition, rowTier } from "../../shared/curve.ts";
import { OCCLUSION_SCALE, occludedColors, occlusion } from "../../shared/exposure.ts";
import { type Level, levelFacts, levelJson, readLevel } from "../../shared/level/format.ts";
import { PALETTE } from "../../shared/palette.ts";
import { splitMix64 } from "../../shared/random.ts";
import { Geometry } from "../../shared/rules/board.ts";
import { type LevelMakeParams, LevelMeasureResult, LevelSearchResult, SEEDS_PER_SEARCH } from "../job-schemas.ts";
import { levelFile } from "../level-content.ts";
import { type Admission, admitArtwork, targetGradeMismatch } from "./admit.ts";
import { type Candidate, type Measurement, measuredHit, rankCandidates } from "./pick.ts";
import { levelReport, type MakeRecord, type StopReason } from "./report.ts";

export const LEVEL_SEARCH = "bead_bus2.level_search";
export const LEVEL_MEASURE = "bead_bus2.level_measure";
/** 每波的 search 子 Job 数（常量，B2-0006 §4）。 */
export const SEARCHES_PER_WAVE = 4;
/** 每波的种子数。 */
export const SEEDS_PER_WAVE = SEARCHES_PER_WAVE * SEEDS_PER_SEARCH;

/** 平台加给产件 Job 的保留参数 `target_grade` 在执行时也在参数里（ADR-0025 §1），游戏参数不声明它。 */
type Params = z.output<typeof LevelMakeParams> & { readonly target_grade?: string };

const PALETTE_HEX = PALETTE.map((p) => p.hex);

export const searchKey = (batch: number) => `search:${batch}`;
export const measureKey = (index: number) => `measure:${index}`;

type AdmitStep =
  | { readonly ok: true; readonly admission: Admission; readonly artwork_title: string }
  | { readonly ok: false; readonly code: string; readonly detail: string };

export async function runLevelMake(ctx: OrchestrationContext<Params>, params: Params): Promise<ProductionOutput> {
  const row = curveRowAtPosition(params.position);
  const tier = rowTier(row);

  // ① 准入派生。
  const admitted = await ctx.step("admit", async (): Promise<AdmitStep> => {
    const mismatch = targetGradeMismatch(params.target_grade, params.position, row);
    if (mismatch !== null) return { ok: false, code: "BEAD_BUS2_TARGET_GRADE_MISMATCH", detail: mismatch };
    const artwork = await ctx.readInput("artwork");
    const outcome = admitArtwork(artwork.content, row);
    if (!outcome.ok) return outcome;
    return { ok: true, admission: outcome.admission, artwork_title: String(artwork.attributes.title) };
  });
  if (!admitted.ok) return ctx.fail(admitted.code, admitted.detail);
  const { admission } = admitted;

  const seed = params.seed ?? ctx.seed();
  const seeds = splitMix64(BigInt(seed), params.seed_budget).map(String);
  const candidates: Candidate[] = [];
  const measurements = new Map<number, Measurement>();
  const hits = () => [...measurements.values()].filter((m) => measuredHit(m, tier)).length;

  const measure = async (chosen: readonly Candidate[]): Promise<void> => {
    if (chosen.length === 0) return;
    for (const c of chosen) {
      if (c.level === null) throw new Error(`level_make: candidate ${c.index} has no level to measure`);
      await ctx.submitChild(
        measureKey(c.index),
        LEVEL_MEASURE,
        { index: c.index, seed: c.seed, level: { ...c.level, artwork: admission.artwork } },
        { required: true },
      );
    }
    const keys = chosen.map((c) => measureKey(c.index));
    const { children } = await ctx.awaitChildren(keys);
    for (const key of keys) {
      const result = LevelMeasureResult.parse(succeededResult(children, key));
      measurements.set(result.index, result);
    }
  };

  // ② 按波搜索与精测。
  let stop: StopReason | null = null;
  const waves = params.seed_budget / SEEDS_PER_WAVE;
  for (let wave = 0; wave < waves; wave++) {
    const keys: string[] = [];
    for (let j = 0; j < SEARCHES_PER_WAVE; j++) {
      const batch = wave * SEARCHES_PER_WAVE + j;
      const indexes = Array.from({ length: SEEDS_PER_SEARCH }, (_, k) => batch * SEEDS_PER_SEARCH + k);
      await ctx.submitChild(
        searchKey(batch),
        LEVEL_SEARCH,
        {
          row_key: row.key,
          artwork: admission.artwork,
          fleets: admission.fleets,
          seeds: indexes.map((index) => ({ index, seed: seeds[index] as string })),
        },
        { required: true },
      );
      keys.push(searchKey(batch));
    }
    const { children } = await ctx.awaitChildren(keys);
    const found = keys.flatMap((key) => LevelSearchResult.parse(succeededResult(children, key)).candidates);
    candidates.push(...found);
    await measure(found.filter((c) => c.level !== null && c.distance === 0));
    await ctx.progress((wave + 1) * SEEDS_PER_WAVE, params.seed_budget);
    if (hits() >= params.count) {
      stop = { kind: "HITS", hits: hits(), evaluated: candidates.length };
      break;
    }
  }
  if (stop === null) {
    // 种子用完、精测命中不够：按便宜档距离从近到远补测，直到有精测读数的候选够产出数或没有可补的。
    let extra = 0;
    for (;;) {
      const usable = [...measurements.values()].filter((m) => m.readings !== null).length;
      const waiting = candidates
        .filter((c) => c.level !== null && !measurements.has(c.index))
        .sort((a, b) => (a.distance as number) - (b.distance as number) || a.index - b.index);
      if (usable >= params.count || waiting.length === 0) break;
      const next = waiting.slice(0, params.count - usable);
      await measure(next);
      extra += next.length;
    }
    stop = { kind: "SEEDS_USED_UP", evaluated: candidates.length, extra };
  }

  // ③ 挑选。
  const ranked = rankCandidates(candidates, measurements, tier);
  const picked = await ctx.step("pick", async () =>
    ranked
      .filter((r) => r.final !== null)
      .slice(0, params.count)
      .map((r) => r.candidate.index),
  );
  if (picked.length === 0) return ctx.fail("BEAD_BUS2_NO_SOLVABLE_LEVEL", noLevelDetail(candidates, measurements));

  // ④ 落件。
  const geometry = new Geometry(admission.artwork.width, admission.artwork.height, admission.artwork.rows);
  const level = occlusion(geometry);
  const occluded = occludedColors(geometry).map((color) => ({
    color,
    share: (level[geometry.colorIndex(color)] as number) / OCCLUSION_SCALE,
  }));
  const record: MakeRecord = {
    row,
    tier,
    position: params.position,
    seed,
    candidates,
    measurements,
    ranked,
    stop,
    occluded,
  };
  const items = picked.map((index, rank): ProducedItem => {
    const chosen = ranked.find((r) => r.candidate.index === index);
    if (chosen === undefined || chosen.candidate.level === null || chosen.measurement === null || chosen.final === null)
      throw new Error(`level_make: picked candidate ${index} is not a measured level`);
    const play = chosen.candidate.level;
    const level: Level = {
      artwork: admission.artwork,
      columns: play.columns,
      levelSeed: play.level_seed,
      waitCapacity: play.wait_capacity,
      witness: play.witness,
    };
    const read = readLevel(JSON.parse(levelJson(level)), PALETTE_HEX);
    if (!read.ok)
      return ctx.fail(
        "PRODUCTION_OUTPUT_INVALID",
        `第 ${index} 号候选的关卡自检不过：${read.problems.map((p) => `${p.path}：${p.message}`).join("；")}`,
      );
    const facts = levelFacts(read.level);
    const m = chosen.measurement;
    return {
      attributes: {
        title: `${admitted.artwork_title}·第 ${params.position} 关`,
        curve_key: row.key,
        ...facts,
        p_rand: chosen.final.pRand,
        p_greedy: chosen.final.pGreedy,
        critical: chosen.final.critical,
        ...(m.min_docks === null ? {} : { min_docks: m.min_docks }),
        readings_exact: m.exact,
        ...(m.states === null ? {} : { states: m.states }),
        tier_hit: chosen.hit,
        seed,
      },
      content: levelFile(read.level),
      report: {
        bytes: new TextEncoder().encode(JSON.stringify(levelReport(record, chosen, rank, facts))),
        media_type: REPORT_MEDIA_TYPE,
      },
    };
  });
  return { items };
}

/** 必需子 Job 等到时一定成功（失败由引擎记 `JOB_CHILD_FAILED` 结束本次尝试）；别的情形是缺陷。 */
function succeededResult(children: Readonly<Record<string, { state: string; result?: unknown }>>, key: string) {
  const child = children[key];
  if (child === undefined || child.state !== "SUCCEEDED")
    throw new Error(`level_make: required child ${key} ended ${child?.state ?? "without an outcome"}`);
  return child.result;
}

/** 没有可产出的关卡时的详情：评估数与三态计数。 */
function noLevelDetail(candidates: readonly Candidate[], measurements: ReadonlyMap<number, Measurement>): string {
  const count = (status: Candidate["status"]) => candidates.filter((c) => c.status === status).length;
  const base = `评估 ${candidates.length} 个种子：可解 ${count("SOLVED")}、无解 ${count("UNSOLVABLE")}、预算用完 ${count("BUDGET_EXHAUSTED")}`;
  return count("SOLVED") === 0 ? base : `${base}；可解候选精测 ${measurements.size} 个，读数都预算用完`;
}
