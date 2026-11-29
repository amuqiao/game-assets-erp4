// 出关编排根 `bead_bus2.level_make`（B2-0006 §2–§5，B2-0011 §4）在 SDK 编排夹具里：分波与波边界判停、子 Job 调用键与
// 参数稳定（人工重试按调用键复用）、只有精测候选能命中、未命中照样产出 tier_hit = false 并写明差在哪条、种子用完时
// 按便宜档距离补测、必需子失败记 JOB_CHILD_FAILED 且详情是调用键、目标档位与行不符、画作对行不合格、无可解候选；
// 批量 plan 写显式种子，同一条目重跑得到同样的关卡。子 Job 在本进程里用真实的执行体与任务函数跑。
import type { ChildOutcome, ProductionOutput } from "@erp4/sdk";
import { GameFailure } from "@erp4/sdk";
import type { FakeSubmittedChild } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { level as levelProduct, levelsMake } from "../../module.ts";
import { LevelsMakeParams, validateLevelContent } from "../../src/server/index.ts";
import { high32, PALETTE, splitMix64 } from "../../src/shared/index.ts";
import { attributeProblems } from "./support/attributes.ts";
import { artOf, artworkInput, contentOf, playChild, reportOf, runMake } from "./support/make.ts";

const p1 = artworkInput(artOf("barn-tractor", "p1"), "谷仓");
const p4 = artworkInput(artOf("barn-tractor", "p4"), "谷仓");
const keysOf = (submitted: readonly FakeSubmittedChild[]) => submitted.map((c) => c.callKey);
const bytesOf = (output: ProductionOutput) =>
  output.items.map((i) => [Buffer.from(i.content.bytes).toString(), Buffer.from(i.report?.bytes ?? []).toString()]);

/** 子 Job 照常执行后改写结果。 */
const rewrite =
  (edit: (child: FakeSubmittedChild, result: Record<string, unknown>) => Record<string, unknown>) =>
  async (child: FakeSubmittedChild): Promise<ChildOutcome> => {
    const outcome = await playChild(child);
    if (outcome.state !== "SUCCEEDED") return outcome;
    return { ...outcome, result: edit(child, structuredClone(outcome.result) as Record<string, unknown>) };
  };

async function failureOf(promise: Promise<unknown>): Promise<GameFailure> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  if (!(error instanceof GameFailure)) throw new Error(`expected a GameFailure, got ${String(error)}`);
  return error;
}

describe("waves and stopping", () => {
  test("a wave is 4 search children × 2 seeds from the seed stream; cheap hits are measured; it stops at the wave boundary", async () => {
    const run = await runMake({ position: 1, seed: 7, seed_budget: 16 }, p1);
    const searches = run.submitted.filter((c) => c.type === "bead_bus2.level_search");
    expect(keysOf(searches)).toEqual(["search:0", "search:1", "search:2", "search:3"]);
    const stream = splitMix64(7n, 16).map(String);
    searches.forEach((c, b) => {
      expect(c.required).toBe(true);
      expect(c.params.row_key).toBe("p1");
      expect(c.params.seeds).toEqual([
        { index: 2 * b, seed: stream[2 * b] },
        { index: 2 * b + 1, seed: stream[2 * b + 1] },
      ]);
    });
    // Every cheap hit of the wave is measured (on intro all eight are), then the measured hits reach count = 1.
    const measures = run.submitted.filter((c) => c.type === "bead_bus2.level_measure");
    expect(keysOf(measures)).toEqual(Array.from({ length: 8 }, (_, i) => `measure:${i}`));
    expect(run.steps).toEqual(["admit", "pick"]);
    expect(run.progress).toEqual([{ done: 8, total: 16 }]);

    const [item] = run.output.items;
    expect(run.output.items).toHaveLength(1);
    expect(attributeProblems(levelProduct, item?.attributes ?? {})).toEqual([]);
    expect(item?.attributes).toMatchObject({
      title: "谷仓·第 1 关",
      curve_key: "p1",
      wait_capacity: 4,
      tier_hit: true,
      readings_exact: true,
      seed: 7,
    });
    // The stored content passes the product's own content check (reader + attributes agree).
    expect(
      validateLevelContent(
        item?.content.bytes as Uint8Array,
        item?.attributes ?? {},
        PALETTE.map((p) => p.hex),
      ),
    ).toEqual([]);
    expect(contentOf(run.output).format).toBe("bead-bus2-level@1");
  });

  test("the report states the target, the conclusion, every candidate, why it stopped and why this one was chosen", async () => {
    const run = await runMake({ position: 4, seed: 7 }, p4);
    const { blocks } = reportOf(run.output);
    expect(blocks.map((b) => b.title)).toEqual(["目标", "结论", "选中候选", "候选", "停止原因", "选中理由"]);
    expect(blocks[1].entries).toEqual(["命中休闲档"]);
    // The downsampled barn fills its whole grid: every colour sits behind others (occlusion listed, highest first).
    expect(blocks[0].blocks[3]).toEqual({
      kind: "METRIC",
      label: "被遮挡的颜色（够不到出口的珠子占比）",
      value: expect.stringMatching(/^([a-z] \d+%、){3}[a-z] \d+%$/),
    });
    expect(blocks[3].rows).toHaveLength(8);
    expect(blocks[3].rows.filter((r: { chosen: string }) => r.chosen === "是")).toHaveLength(1);
    expect(blocks[4].entries).toEqual(["精测命中 8 个，达到产出数（评估 8 个种子）"]);
    expect(blocks[5].entries[0]).toMatch(/^选中第 \d+ 号候选：精测命中；命中的 8 个候选按离区间中心的归一距离排/);
  });

  test("count 3 gives three different measured levels, best first", async () => {
    const run = await runMake({ position: 1, seed: 7, count: 3 }, p1);
    expect(run.output.items).toHaveLength(3);
    expect(new Set(run.output.items.map((i) => Buffer.from(i.content.bytes).toString())).size).toBe(3);
    expect(reportOf(run.output, 1).blocks[5].entries[0]).toMatch(/（按排序第 2 名）/);
  });

  test("without a seed parameter the Job's own seed is used and written into the attributes", async () => {
    const run = await runMake({ position: 1, seed_budget: 8 }, p1, { seed: 1234 });
    expect(run.output.items[0]?.attributes.seed).toBe(1234);
    expect(run.submitted[0]?.params.seeds).toEqual([
      { index: 0, seed: splitMix64(1234n, 1)[0]?.toString() },
      { index: 1, seed: splitMix64(1234n, 2)[1]?.toString() },
    ]);
  });
});

describe("hits come only from measurements", () => {
  /** 精测读数改成入门档不可能命中的随机胜率。 */
  const missMeasure = rewrite((child, result) =>
    child.type === "bead_bus2.level_measure"
      ? { ...result, readings: { ...(result.readings as object), p_rand: 0.2 } }
      : result,
  );

  test("cheap hits the measure misses never hit: every wave runs, the nearest is still produced with tier_hit = false and what missed", async () => {
    const run = await runMake({ position: 1, seed: 7, seed_budget: 16 }, p1, { children: missMeasure });
    expect(keysOf(run.submitted.filter((c) => c.type === "bead_bus2.level_search"))).toHaveLength(8);
    expect(run.progress).toEqual([
      { done: 8, total: 16 },
      { done: 16, total: 16 },
    ]);
    const [item] = run.output.items;
    expect(item?.attributes).toMatchObject({ tier_hit: false, p_rand: 0.2 });
    const { blocks } = reportOf(run.output);
    expect(blocks[1].entries).toEqual(["未命中入门档", "随机玩家胜率 = 0.200，区间 ≥ 0.7，偏难"]);
    // Every intro candidate was a cheap hit, so all were measured and nothing is left to measure afterwards.
    expect(blocks[4].entries).toEqual(["种子用完（评估 16 个），补测 0 个"]);
    expect(blocks[5].entries[0]).toMatch(/没有精测命中的候选，取有精测读数的候选里离档位区间最近的/);
  });

  test("with no cheap hit, once the seeds are used up the nearest candidates by cheap distance are measured up to count", async () => {
    // Cheap distances 1 + (7·i mod 16) / 100: the two nearest are seeds 0 and 7.
    const noCheapHit = rewrite((child, result) =>
      child.type === "bead_bus2.level_search"
        ? {
            candidates: (result.candidates as { index: number; distance: number | null }[]).map((c) => ({
              ...c,
              distance: c.distance === null ? null : 1 + ((7 * c.index) % 16) / 100,
            })),
          }
        : result,
    );
    const run = await runMake({ position: 1, seed: 7, seed_budget: 16, count: 2 }, p1, { children: noCheapHit });
    expect(keysOf(run.submitted.filter((c) => c.type === "bead_bus2.level_measure"))).toEqual([
      "measure:0",
      "measure:7",
    ]);
    expect(run.output.items).toHaveLength(2);
    // The measure itself hits, so the produced levels hit although the cheap readings were "far".
    expect(run.output.items.map((i) => i.attributes.tier_hit)).toEqual([true, true]);
    expect(reportOf(run.output).blocks[4].entries).toEqual(["种子用完（评估 16 个），补测 2 个"]);
  });
});

describe("failures", () => {
  test("a required child that fails ends the root with JOB_CHILD_FAILED naming its call key; a retry reuses the same keys and params", async () => {
    let first: readonly FakeSubmittedChild[] = [];
    const failing = async (child: FakeSubmittedChild): Promise<ChildOutcome> =>
      child.callKey === "measure:3" ? { state: "FAILED", job_id: "job-m3", code: "JOB_TIMEOUT" } : playChild(child);
    const failure = await failureOf(
      runMake({ position: 1, seed: 7 }, p1, {
        children: failing,
        onSubmitted: (s) => {
          first = [...s];
        },
      }),
    );
    expect(failure.code).toBe("JOB_CHILD_FAILED");
    expect(failure.detail).toMatch(/^measure:3/);
    // The manual retry submits the same children under the same keys with the same parameters (the engine reuses the
    // succeeded ones after checking the parameter hash), and ends as a clean run does.
    const retry = await runMake({ position: 1, seed: 7 }, p1);
    expect(retry.submitted.slice(0, first.length)).toEqual(first);
    const clean = await runMake({ position: 1, seed: 7 }, p1);
    expect(bytesOf(retry.output)).toEqual(bytesOf(clean.output));
  });

  test("a target grade other than the row's fails the first step, before any child", async () => {
    let submitted: readonly FakeSubmittedChild[] = [];
    const failure = await failureOf(
      runMake({ position: 1, seed: 7, target_grade: "casual" }, p1, {
        onSubmitted: (s) => {
          submitted = s;
        },
      }),
    );
    expect(failure.code).toBe("BEAD_BUS2_TARGET_GRADE_MISMATCH");
    expect(failure.detail).toBe("目标档位为 休闲（casual），第 1 关的曲线行是 p1：入门，10–12 车，3 色");
    expect(submitted).toEqual([]);
    const matching = await runMake({ position: 1, seed: 7, seed_budget: 8, target_grade: "intro" }, p1);
    expect(matching.output.items[0]?.attributes.tier_hit).toBe(true);
  });

  test("an artwork that does not fit the position's row fails, saying which condition failed", async () => {
    const failure = await failureOf(runMake({ position: 11, seed: 7 }, p1));
    expect(failure.code).toBe("BEAD_BUS2_ARTWORK_NOT_ADMITTED");
    expect(failure.detail).toMatch(
      /^对曲线行 c3：挑战，22–30 车，5–7 色：珠子数：要求 \d+–\d+，实际 63；颜色数：要求 5–7/,
    );
  });

  test("no solvable candidate fails with BEAD_BUS2_NO_SOLVABLE_LEVEL and the counts", async () => {
    const unsolvable = rewrite((_child, result) => ({
      candidates: (result.candidates as object[]).map((c) => ({
        ...c,
        status: "UNSOLVABLE",
        level: null,
        readings: null,
        distance: null,
      })),
    }));
    const failure = await failureOf(runMake({ position: 1, seed: 7, seed_budget: 8 }, p1, { children: unsolvable }));
    expect(failure.code).toBe("BEAD_BUS2_NO_SOLVABLE_LEVEL");
    expect(failure.detail).toBe("评估 8 个种子：可解 0、无解 8、预算用完 0");
  });
});

describe("batch (one grade per batch)", () => {
  test("the plan writes explicit seeds and no platform keys; an entry runs to the same level again; an entry of another grade fails", async () => {
    const plan = levelsMake.kind === "BATCH" ? levelsMake.plan : null;
    if (plan === null) throw new Error("levels_make is a batch");
    const params = LevelsMakeParams.parse({
      entries: [
        { artwork: p1.item_id, position: 1 },
        { artwork: p4.item_id, position: 4 },
      ],
      seed: 11,
      seed_budget: 8,
    });
    const entries = plan(params);
    expect(entries).toEqual(plan(params));
    expect(entries.map((e) => e.seed)).toEqual(splitMix64(11n, 2).map(high32));
    for (const e of entries) expect(Object.keys(e)).not.toContain("target_grade");
    // The platform hands the batch's target grade to every entry.
    const [intro, casual] = entries.map((e) => ({ ...(e as object), target_grade: "intro" })) as {
      position: number;
      seed: number;
      seed_budget: number;
      count: number;
      target_grade: string;
    }[];
    const once = await runMake(intro as NonNullable<typeof intro>, p1);
    const again = await runMake(intro as NonNullable<typeof intro>, p1);
    expect(bytesOf(again.output)).toEqual(bytesOf(once.output));
    expect(once.output.items[0]?.attributes.seed).toBe(entries[0]?.seed);
    const mismatch = await failureOf(runMake(casual as NonNullable<typeof casual>, p4));
    expect(mismatch.code).toBe("BEAD_BUS2_TARGET_GRADE_MISMATCH");
  });
});
