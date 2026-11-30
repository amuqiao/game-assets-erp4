// 出关编排 `bead_bus2.level_make`（B2-0010，R19、R28–R32、R35）：准入（规格校验、画作准入、取 N 与合并、目标点、
// 不可达判定）、挑选（只有精测能命中；排序键）、每波精测与补测、一候选一个 `level_build` 子 Job（调用键与参数稳定）、
// 落件（属性全表、读回自检、报告）、失败语义（规格不合法、画作不合格、全部构造失败、全部违反硬约束、子 Job 失败）。
// 子 Job 在本进程里用真实的执行体与任务函数跑，加难上限注入小值（默认值不改）。
import { createHash } from "node:crypto";
import { GameFailure, type InputItem } from "@erp4/sdk";
import type { FakeSubmittedChild } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { level as levelProduct } from "../../module.ts";
import {
  admitLevel,
  artSizeByKey,
  artworkAttributes,
  artworkPng,
  type BuildRecord,
  canonicalJson,
  decideUnreachable,
  type Measurement,
  PNG_MEDIA_TYPE,
  preciseViolations,
  rankCandidates,
  specDigestOf,
  topUpMeasures,
  usableMeasurements,
  validateLevelContent,
  WAVE_SIZE,
  waveMeasures,
} from "../../src/server/index.ts";
import {
  drawN,
  drawTargets,
  PALETTE,
  resolveSpec,
  type SpecInput,
  STREAMS,
  specPreset,
} from "../../src/shared/index.ts";
import { attributeProblems } from "./support/attributes.ts";
import { artworkInput, childPlayer, contentOf, reportOf, rewrite, runMake } from "./support/make.ts";

const cat = artworkInput("s17x18", "猫");
const easy = specPreset("easy");
/** dock5 without the 17×18 intro override (R39): the fixtures are 17×18 and some tests need the tight target there. */
const dock5Everywhere: SpecInput = { ...specPreset("dock5"), key: "dock5-all", by_size: {} };
/** A spec as Job params (JSON, mutable tuples). */
const json = (spec: SpecInput) => JSON.parse(JSON.stringify(spec));
const keysOf = (submitted: readonly FakeSubmittedChild[], type?: string) =>
  submitted.filter((c) => type === undefined || c.type === type).map((c) => c.callKey);
const bytesOf = (output: { items: readonly { content: { bytes: Uint8Array }; report?: { bytes: Uint8Array } }[] }) =>
  output.items.map((i) => [Buffer.from(i.content.bytes).toString(), Buffer.from(i.report?.bytes ?? []).toString()]);

async function failureOf(promise: Promise<unknown>): Promise<GameFailure> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  if (!(error instanceof GameFailure)) throw new Error(`expected a GameFailure, got ${String(error)}`);
  return error;
}

/** 17×18 竖条画：左半 a、右半 j，每色都贴着底边，车位压力估计很低。 */
function stripes(): InputItem {
  const grid = {
    width: 17,
    height: 18,
    rows: Array.from({ length: 18 }, () => `${"a".repeat(8)}${"j".repeat(9)}`),
  };
  return {
    item_id: "artwork-stripes",
    product: "artwork",
    attributes: artworkAttributes({ title: "竖条", size: artSizeByKey("s17x18"), source_kind: "generated" }, grid, 1),
    content: artworkPng(grid),
    media_type: PNG_MEDIA_TYPE,
  };
}

const withColors = (spec: SpecInput, colors: readonly [number, number]): SpecInput => ({
  ...spec,
  structure: { ...spec.structure, colors },
});

describe("admission (step ①)", () => {
  test("a spec with mechanisms is refused in P1, every problem at once", () => {
    const outcome = admitLevel(cat.content, specPreset("teach-freeze"), 7n);
    expect(outcome).toEqual({
      ok: false,
      code: "BEAD_BUS2_SPEC_INVALID",
      detail: "structure.mechanisms：机制尚未实现：P1 的规格机制数量只能为 [0, 0]",
    });
    const bad = admitLevel(cat.content, { ...easy, targets: { dock_pressure: [3, 2], critical: [0, 1] } }, 7n);
    expect(bad).toMatchObject({ ok: false, code: "BEAD_BUS2_SPEC_INVALID" });
    expect(!bad.ok && bad.detail).toMatch(/targets\.dock_pressure：targets\.dock_pressure 下限 3 大于上限 2/);
  });

  test("the reserved unreachable policies are refused, not silently replaced (R19)", () => {
    for (const policy of ["reject", "downgrade"] as const)
      expect(admitLevel(cat.content, { ...easy, on_unreachable: policy }, 7n)).toEqual({
        ok: false,
        code: "BEAD_BUS2_SPEC_INVALID",
        detail: `on_unreachable：不可达策略 ${policy} 尚未实现（首版只有 nearest）`,
      });
  });

  test("an artwork that is not a preset size, or whose colors the spec cannot reach, is not admitted", () => {
    const odd = artworkPng({ width: 10, height: 10, rows: Array(10).fill("a".repeat(10)) });
    expect(admitLevel(odd, easy, 7n)).toEqual({
      ok: false,
      code: "BEAD_BUS2_ARTWORK_NOT_ADMITTED",
      detail: "画作 10×10 不是预设尺寸（17×18、24×28、30×32、38×42、38×52）",
    });
    expect(admitLevel(cat.content, withColors(easy, [4, 4]), 7n)).toEqual({
      ok: false,
      code: "BEAD_BUS2_ARTWORK_NOT_ADMITTED",
      detail: "画作 3 色，规格要求至少 4 色（只能往下合并、不能补色）",
    });
    expect(admitLevel(Uint8Array.of(1), easy, 7n)).toMatchObject({
      ok: false,
      code: "BEAD_BUS2_ARTWORK_NOT_ADMITTED",
      detail: expect.stringMatching(/^PNG 无法读取/),
    });
  });

  test("N is drawn once from the root seed, the artwork merged to N, the fleet split by Smax, targets drawn", () => {
    const outcome = admitLevel(cat.content, withColors(easy, [2, 2]), 7n);
    if (!outcome.ok) throw new Error(outcome.detail);
    const a = outcome.admission;
    expect([a.size, a.sourceColors, a.nRange, a.n]).toEqual(["s17x18", 3, [2, 2], 2]);
    expect(a.merges).toHaveLength(1);
    expect(a.merges[0]).toMatchObject({ colors: 2 });
    expect(Object.keys(a.artwork.palette)).toHaveLength(2);
    expect(a.fleet.every((car) => car.seats <= 15)).toBe(true);
    expect(a.fleet.reduce((sum, car) => sum + car.seats, 0)).toBe(Number(cat.attributes.beads));
    const resolved = resolveSpec(withColors(easy, [2, 2]), "s17x18");
    expect(a.targets).toEqual(drawTargets(resolved, 7n));
    expect(a.resolved).toEqual(resolved);
    expect(a.unreachable).toBeNull();
    // Without a color range N is the artwork's own color count: no merge (R44); the same seed gives the same result.
    const free = admitLevel(cat.content, easy, 7n);
    if (!free.ok) throw new Error(free.detail);
    expect([free.admission.nRange, free.admission.n, free.admission.merges]).toEqual([[3, 3], 3, []]);
    expect(drawN(resolveSpec(easy, "s17x18"), 3, 7n)).toEqual({ ok: true, n: 3, range: [3, 3] });
    expect(admitLevel(cat.content, easy, 7n)).toEqual(free);
  });

  test("the spec digest is the first 16 hex of sha256 over canonical JSON (key order does not matter)", () => {
    const { targets, ...rest } = easy;
    const reordered = JSON.parse(JSON.stringify({ targets, ...rest })) as SpecInput;
    expect(Object.keys(reordered)[0]).toBe("targets");
    expect(specDigestOf(reordered)).toBe(specDigestOf(easy));
    expect(specDigestOf(easy)).toBe(createHash("sha256").update(canonicalJson(easy)).digest("hex").slice(0, 16));
    expect(specDigestOf(easy)).not.toBe(specDigestOf(specPreset("dock3")));
    expect(canonicalJson({ b: 1, a: [2, { d: undefined, c: 3 }] })).toBe('{"a":[2,{"c":3}],"b":1}');
  });

  test("a dock target above the artwork's estimate triggers nearest: generate anyway, say so (R19)", () => {
    const outcome = admitLevel(stripes().content, dock5Everywhere, 7n);
    if (!outcome.ok) throw new Error(outcome.detail);
    const { features, unreachable, targets } = outcome.admission;
    expect(features.ceilingDock).toBeLessThan(5);
    expect(targets.dock_pressure).toBe(5);
    expect(unreachable).toEqual({
      policy: "nearest",
      note: `画作车位压力估计 ${features.ceilingDock} < 目标点 5，按 nearest 跑满候选`,
    });
  });
});

describe("unreachable strategies (R19)", () => {
  test("not triggered when the dock target is within the estimate or absent", () => {
    expect(decideUnreachable("nearest", { targets: { dock_pressure: 3 }, ceilingDock: 3 })).toEqual({
      triggered: false,
    });
    expect(decideUnreachable("reject", { targets: { critical: 9 }, ceilingDock: 1 })).toEqual({ triggered: false });
  });

  test("nearest keeps the targets; reject and downgrade are registered but not implemented", () => {
    const input = { targets: { dock_pressure: 4, critical: 2 }, ceilingDock: 2 };
    expect(decideUnreachable("nearest", input)).toEqual({
      triggered: true,
      policy: "nearest",
      decision: {
        action: "generate",
        targets: input.targets,
        note: "画作车位压力估计 2 < 目标点 4，按 nearest 跑满候选",
      },
    });
    for (const policy of ["reject", "downgrade"] as const)
      expect(decideUnreachable(policy, input)).toEqual({
        triggered: true,
        policy,
        decision: {
          action: "fail",
          code: "BEAD_BUS2_SPEC_INVALID",
          detail: `不可达策略 ${policy} 尚未实现（首版只有 nearest）`,
        },
      });
  });
});

describe("ranking and measuring (pure)", () => {
  const spec = resolveSpec(easy, "s17x18");
  const targets = { dock_pressure: 2, critical: 1 };
  const built = (index: number, loss: number, extra: Partial<Extract<BuildRecord, { status: "BUILT" }>> = {}) =>
    ({
      index,
      status: "BUILT",
      layout: "peel_round_robin",
      start: 0,
      starts: 1,
      columns: [[{ color: "a", seats: 3 }]],
      witness: [0],
      readings: { dock_pressure: 2, safe_share: 1, critical: 0, decisions: 0 },
      loss,
      terms: [],
      reached: loss === 0,
      base_loss: loss,
      evaluations: 1,
      retractions: { unsolvable: 0, budget_exhausted: 0, loss_up: 0, constraint: 0 },
      trace: [],
      violations: [],
      ...extra,
    }) as BuildRecord;
  const measured = (
    index: number,
    readings: { dock_pressure: number | null; safe_share: number; critical: number },
    info: { blind_steps?: number; p_greedy?: number } = {},
  ) =>
    ({
      index,
      status: "SOLVED",
      readings: {
        ...readings,
        decisions: 1,
        blind_steps: info.blind_steps ?? 0,
        traps: 0,
        p_greedy: info.p_greedy ?? 1,
        p_rand: 1,
        p_rand_exact: true,
        states: 10,
      },
      exact: readings.dock_pressure !== null,
    }) as Measurement;

  test("hit first, then having precise readings, then loss, then index; violators and failures are left out", () => {
    const builds: BuildRecord[] = [
      built(0, 0),
      built(1, 0.5),
      built(2, 0.1, { violations: ["盲发 3 > blind_max 0"] }),
      { index: 3, status: "BASE_UNBUILDABLE", detail: "x", evaluations: 1 },
      built(4, 0.2),
      built(5, 0.05),
    ];
    const measurements = new Map<number, Measurement>([
      [0, measured(0, { dock_pressure: 3, safe_share: 0.9, critical: 1 })], // precise miss: loss 2
      [1, measured(1, { dock_pressure: 2, safe_share: 0.92, critical: 1 })], // precise hit
      [4, measured(4, { dock_pressure: null, safe_share: 0.9, critical: 1 })], // unknown: never a hit
    ]);
    const ranked = rankCandidates(builds, measurements, targets, spec);
    expect(ranked.map((r) => [r.build.index, r.hit, r.precise !== null, r.loss])).toEqual([
      [1, true, true, 0],
      [0, false, true, 2],
      [4, false, true, ranked[2]?.loss],
      [5, false, false, 0.05],
    ]);
    expect(ranked[2]?.loss).toBeGreaterThan(2);
  });

  test("a wave measures its reached candidates, else its best one while measured readings are short", () => {
    const wave = [built(0, 0.3), built(1, 0), built(2, 0.1), built(3, 0, { violations: ["x"] })];
    expect(waveMeasures(wave, 0, 1)).toEqual([1]);
    const none = [built(0, 0.3), built(1, 0.2), built(2, 0.2)];
    expect(waveMeasures(none, 0, 1)).toEqual([1]);
    expect(waveMeasures(none, 1, 1)).toEqual([]);
    expect(waveMeasures([{ index: 0, status: "READINGS_UNKNOWN", detail: "", evaluations: 3 }], 0, 1)).toEqual([]);
  });

  test("top-up measures by quick loss until enough candidates have precise readings", () => {
    const builds = [built(0, 0.3), built(1, 0.2), built(2, 0.1), built(3, 0.05, { violations: ["x"] })];
    const some = new Map([[2, measured(2, { dock_pressure: 2, safe_share: 0.9, critical: 1 })]]);
    expect(topUpMeasures(builds, some, 3, spec)).toEqual([1, 0]);
    expect(topUpMeasures(builds, some, 1, spec)).toEqual([]);
  });

  test("precise re-check of the hard constraints (R41): a violating measurement is neither usable nor ranked", () => {
    expect([spec.blindMax, spec.pGreedyMin]).toEqual([1, 0.1]);
    const builds = [built(0, 0.3), built(1, 0.2)];
    const guessy = measured(1, { dock_pressure: 2, safe_share: 0.9, critical: 1 }, { p_greedy: 0.05 });
    const blind = measured(0, { dock_pressure: 2, safe_share: 0.9, critical: 1 }, { blind_steps: 2 });
    expect(preciseViolations(guessy, spec)).toEqual(["可见贪心胜率 0.05 < p_greedy_min 0.1"]);
    expect(preciseViolations(blind, spec)).toEqual(["盲发步数 2 > blind_max 1"]);
    const measurements = new Map([[1, guessy]]);
    expect(usableMeasurements(measurements, spec)).toBe(0);
    expect(topUpMeasures(builds, measurements, 1, spec)).toEqual([0]);
    expect(rankCandidates(builds, measurements, targets, spec).map((r) => r.build.index)).toEqual([0]);
  });
});

describe("orchestration", () => {
  test("one level_build child per candidate in one wave of 8; params from the seed; the level and its report", async () => {
    const run = await runMake({ spec: "easy", seed: 7, candidates: 8 }, cat);
    const builds = run.submitted.filter((c) => c.type === "bead_bus2.level_build");
    expect(keysOf(builds)).toEqual(Array.from({ length: 8 }, (_, i) => `build:${i}`));
    builds.forEach((c, i) => {
      expect(c.required).toBe(true);
      expect(c.params).toMatchObject({
        index: i,
        size: "s17x18",
        spec: easy,
        candidate_seed: STREAMS.candidate(7n, i).toString(),
      });
      expect(c.params).not.toHaveProperty("limits");
    });
    const measures = run.submitted.filter((c) => c.type === "bead_bus2.level_measure");
    expect(measures.length).toBeGreaterThan(0);
    for (const m of measures) expect(m.required).toBe(true);
    expect(run.steps).toEqual(["admit", "pick", "emit"]);
    expect(run.progress).toEqual([{ done: 8, total: 8 }]);

    expect(run.output.items).toHaveLength(1);
    const [item] = run.output.items;
    const attributes = item?.attributes ?? {};
    expect(attributeProblems(levelProduct, attributes)).toEqual([]);
    expect(
      validateLevelContent(
        item?.content.bytes as Uint8Array,
        attributes,
        PALETTE.map((p) => p.hex),
      ),
    ).toEqual([]);
    expect(contentOf(run.output).format).toBe("bead-bus2-level@2");
    expect(attributes).toMatchObject({
      title: expect.stringMatching(/^猫·easy·#\d$/),
      spec_key: "easy",
      spec_digest: specDigestOf(easy),
      seed: 7,
      layout: "peel_round_robin",
      size: "s17x18",
      colors_source: 3,
      seat_cap: 15,
      columns: 3,
      mech_total: 0,
      mechanisms: [],
      spec_downgraded: false,
      base_blind: 0,
    });
    expect(attributes).not.toHaveProperty("unreachable_policy");
    expect(attributes.target_dock_pressure).toBeGreaterThanOrEqual(1);
    expect(typeof attributes.spec_hit).toBe("boolean");
    expect(attributes.spec_hit).toBe(attributes.loss === 0);
    const { blocks } = reportOf(run.output);
    expect(blocks.map((b) => b.title)).toEqual([
      "目标",
      "结论",
      "选中候选",
      "加难轨迹（选中候选被接受的操作）",
      "候选",
      "停止原因",
    ]);
    expect(blocks[4].rows).toHaveLength(8);
    expect(blocks[4].rows.filter((r: { chosen: string }) => r.chosen === "是")).toHaveLength(1);
    expect(blocks[3].rows[0]).toMatchObject({ op: "基础关" });
    const target = blocks[0].blocks as { label?: string; title?: string; entries?: string[] }[];
    expect(target.find((b) => b.title === "保真分口径")?.entries?.[1]).toBe(
      "画作属性 fidelity 是规整时的像素口径（像素一致率），与上面不是同一个数",
    );
  });

  test("candidates = 1: a single build child, no picking among many", async () => {
    const run = await runMake({ spec: "easy", seed: 7, candidates: 1 }, cat);
    expect(keysOf(run.submitted, "bead_bus2.level_build")).toEqual(["build:0"]);
    expect(keysOf(run.submitted, "bead_bus2.level_measure")).toEqual(["measure:0"]);
    expect(run.output.items[0]?.attributes.title).toBe("猫·easy·#0");
    expect(reportOf(run.output).blocks[4].rows).toHaveLength(1);
  });

  test("waves of 8: ten candidates that never hit run as 8 + 2, then stop as used up", async () => {
    const run = await runMake({ spec: json(dock5Everywhere), seed: 7, candidates: 10 }, cat);
    expect(keysOf(run.submitted, "bead_bus2.level_build")).toEqual(Array.from({ length: 10 }, (_, i) => `build:${i}`));
    expect(WAVE_SIZE).toBe(8);
    expect(run.progress).toEqual([
      { done: 8, total: 10 },
      { done: 10, total: 10 },
    ]);
    // The first build of the second wave comes after the first wave's measure.
    const order = keysOf(run.submitted);
    expect(order.indexOf("build:8")).toBeGreaterThan(order.findIndex((k) => k.startsWith("measure:")));
    expect(run.output.items[0]?.attributes.spec_hit).toBe(false);
    expect(reportOf(run.output).blocks.at(-1).entries[0]).toMatch(/^候选用完（构造了 10 个），补测 \d+ 个$/);
  });

  test("count 3 of 4 candidates gives three different measured levels, best first", async () => {
    const run = await runMake({ spec: "easy", seed: 7, candidates: 4, count: 3 }, cat);
    expect(run.output.items).toHaveLength(3);
    expect(new Set(run.output.items.map((i) => Buffer.from(i.content.bytes).toString())).size).toBe(3);
    const losses = run.output.items.map((i) => Number(i.attributes.loss));
    expect([...losses].sort((a, b) => a - b)).toEqual(losses);
    for (const item of run.output.items) expect(item.attributes.readings_exact).toBe(true);
    expect(reportOf(run.output, 1).blocks[2].blocks[1]).toEqual({ kind: "METRIC", label: "排序名次", value: 2 });
  });

  test("the same parameters make the same bytes; without a seed the Job's own seed is used", async () => {
    const a = await runMake({ spec: "easy", seed: 11, candidates: 2 }, cat);
    const b = await runMake({ spec: "easy", seed: 11, candidates: 2 }, cat);
    expect(bytesOf(b.output)).toEqual(bytesOf(a.output));
    const own = await runMake({ spec: "easy", candidates: 1 }, cat, { seed: 1234 });
    expect(own.output.items[0]?.attributes.seed).toBe(1234);
    expect(own.submitted[0]?.params.candidate_seed).toBe(STREAMS.candidate(1234n, 0).toString());
  });

  test("an inline spec and an on_unreachable override reach admission; a spec error fails before any child", async () => {
    const spec = JSON.parse(JSON.stringify({ ...withColors(easy, [2, 2]), key: "mine" }));
    const inline = await runMake({ spec, seed: 7, candidates: 1 }, cat);
    expect(inline.output.items[0]?.attributes).toMatchObject({ spec_key: "mine", colors: 2 });
    let submitted: readonly FakeSubmittedChild[] = [];
    const failure = await failureOf(
      runMake({ spec: "easy", seed: 7, on_unreachable: "reject" }, cat, { onSubmitted: (s) => (submitted = s) }),
    );
    expect([failure.code, failure.detail]).toEqual([
      "BEAD_BUS2_SPEC_INVALID",
      "on_unreachable：不可达策略 reject 尚未实现（首版只有 nearest）",
    ]);
    expect(submitted).toEqual([]);
  });

  test("nearest when the artwork cannot reach the dock target: all candidates run, marked unreachable and missed", async () => {
    const run = await runMake({ spec: json(dock5Everywhere), seed: 7, candidates: 3 }, stripes());
    expect(keysOf(run.submitted, "bead_bus2.level_build")).toEqual(["build:0", "build:1", "build:2"]);
    expect(run.output.items[0]?.attributes).toMatchObject({ unreachable_policy: "nearest", spec_hit: false });
    const target = reportOf(run.output).blocks[0].blocks as { label: string; value: unknown }[];
    expect(target.find((b) => b.label === "不可达（nearest）")?.value).toMatch(/^画作车位压力估计 \d < 目标点 5/);
  });
});

describe("hits come only from measurements", () => {
  test("a quick hit measured off the target is not a hit; the conclusion says which metric and which way", async () => {
    const off = rewrite((child, result) =>
      child.type === "bead_bus2.level_measure"
        ? { ...result, readings: { ...(result.readings as object), dock_pressure: 5 } }
        : child.type === "bead_bus2.level_build" && result.status === "BUILT"
          ? { ...result, loss: 0, reached: true }
          : result,
    );
    const run = await runMake({ spec: "easy", seed: 7, candidates: 2 }, cat, { children: off });
    // Every reached candidate of the wave was measured; none hit, so no top-up is needed (count 1).
    expect(keysOf(run.submitted, "bead_bus2.level_measure")).toEqual(["measure:0", "measure:1"]);
    expect(run.output.items[0]?.attributes).toMatchObject({ spec_hit: false, dock_pressure: 5 });
    const { blocks } = reportOf(run.output);
    expect(blocks[1].entries[0]).toMatch(/^未命中规格 easy（损失 [\d.]+）$/);
    expect(blocks[1].entries).toContainEqual(expect.stringMatching(/^车位压力 = 5，目标点 \d（区间 \[1, 2\]），偏难$/));
  });

  test("a measurement on the target is a hit: the run stops at the wave boundary with HITS", async () => {
    let targets: Record<string, number> = {};
    const onTarget = rewrite((child, result) => {
      if (child.type === "bead_bus2.level_build") targets = child.params.targets as Record<string, number>;
      if (child.type !== "bead_bus2.level_measure") return result;
      return { ...result, readings: { ...(result.readings as object), ...targets } };
    });
    const run = await runMake({ spec: "easy", seed: 7, candidates: 16 }, cat, { children: onTarget });
    expect(keysOf(run.submitted, "bead_bus2.level_build")).toHaveLength(8);
    expect(run.output.items[0]?.attributes).toMatchObject({ spec_hit: true, loss: 0 });
    expect(reportOf(run.output).blocks[1].entries).toEqual(["命中规格 easy（损失 0）"]);
    expect(reportOf(run.output).blocks.at(-1).entries[0]).toMatch(/^精测命中 \d+ 个，达到产出数（构造了 8 个候选）$/);
  });
});

describe("failures", () => {
  test("a failed build child fails the root with JOB_CHILD_FAILED naming its call key", async () => {
    const play = childPlayer();
    const failing = async (child: FakeSubmittedChild) =>
      child.callKey === "build:3" ? ({ state: "FAILED", job_id: "j", code: "JOB_TIMEOUT" } as const) : play(child);
    const failure = await failureOf(runMake({ spec: "easy", seed: 7, candidates: 8 }, cat, { children: failing }));
    expect([failure.code, failure.detail]).toEqual(["JOB_CHILD_FAILED", "build:3: JOB_TIMEOUT"]);
  });

  test("every candidate unbuildable: BEAD_BUS2_BASE_UNBUILDABLE with each candidate's reason", async () => {
    const unbuildable = rewrite((child, result) =>
      child.type === "bead_bus2.level_build"
        ? { index: result.index, status: "BASE_UNBUILDABLE", detail: "第 3 步等待 6 辆", evaluations: 1 }
        : result,
    );
    const failure = await failureOf(runMake({ spec: "easy", seed: 7, candidates: 2 }, cat, { children: unbuildable }));
    expect([failure.code, failure.detail]).toEqual([
      "BEAD_BUS2_BASE_UNBUILDABLE",
      "2 个候选都构造失败\n候选 0：第 3 步等待 6 辆\n候选 1：第 3 步等待 6 辆",
    ]);
  });

  test("every candidate's base readings unknown: BEAD_BUS2_READINGS_UNKNOWN naming the reading and budget", async () => {
    const reason = "第 0 个起点的基础关快档读数说不清：车位压力：D = 1 的求解用完 20000 节点预算仍未判出可解与否";
    const unknown = rewrite((child, result) =>
      child.type === "bead_bus2.level_build"
        ? { index: result.index, status: "READINGS_UNKNOWN", detail: reason, evaluations: 1 }
        : result,
    );
    const failure = await failureOf(runMake({ spec: "easy", seed: 7, candidates: 2 }, cat, { children: unknown }));
    expect([failure.code, failure.detail]).toEqual([
      "BEAD_BUS2_READINGS_UNKNOWN",
      `2 个候选的基础关快档读数都说不清\n候选 0：${reason}\n候选 1：${reason}`,
    ]);
    // Mixed with an unbuildable candidate it stays BASE_UNBUILDABLE.
    const mixed = rewrite((child, result) =>
      child.type === "bead_bus2.level_build"
        ? result.index === 0
          ? { index: 0, status: "READINGS_UNKNOWN", detail: reason, evaluations: 1 }
          : { index: result.index, status: "BASE_UNBUILDABLE", detail: "x", evaluations: 1 }
        : result,
    );
    const other = await failureOf(runMake({ spec: "easy", seed: 7, candidates: 2 }, cat, { children: mixed }));
    expect(other.code).toBe("BEAD_BUS2_BASE_UNBUILDABLE");
  });

  test("every built candidate breaks a hard constraint: BEAD_BUS2_CONSTRAINT_UNMET naming it", async () => {
    const violating = rewrite((child, result) =>
      child.type === "bead_bus2.level_build" ? { ...result, violations: ["盲发 3 > blind_max 0"] } : result,
    );
    let submitted: readonly FakeSubmittedChild[] = [];
    const failure = await failureOf(
      runMake({ spec: "easy", seed: 7, candidates: 2 }, cat, {
        children: violating,
        onSubmitted: (s) => (submitted = s),
      }),
    );
    expect([failure.code, failure.detail]).toEqual([
      "BEAD_BUS2_CONSTRAINT_UNMET",
      "2 个构造成功的候选都违反硬约束\n候选 0：盲发 3 > blind_max 0\n候选 1：盲发 3 > blind_max 0",
    ]);
    expect(keysOf(submitted, "bead_bus2.level_measure")).toEqual([]);
  });
});
