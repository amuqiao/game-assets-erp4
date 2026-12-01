// 出关编排 `bead_bus2.level_make`（B2-0010，R19、R28–R32、R35、R37）：准入（规格校验、画作准入、取 N 与合并、L2 胜率
// 目标点；不判不可达）、挑选（只有精测能命中；排序键；精测复核盲发与车位余量）、每波精测与补测、一候选一个
// `level_build` 子 Job（调用键与参数稳定）、落件（属性全表、读回自检、报告）、不可达（全部候选没命中才按策略处理，
// nearest 跑满候选）、失败语义（规格不合法、画作不合格、全部构造失败、全部违反硬约束、子 Job 失败）。
// 子 Job 在本进程里用真实的执行体与任务函数跑，加难上限注入小值（默认值不改）。
import { createHash } from "node:crypto";
import { GameFailure, type ReportBlock } from "@erp4/sdk";
import type { FakeSubmittedChild } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { levelMake, level as levelProduct } from "../../module.ts";
import {
  admitLevel,
  artworkPng,
  type BuildRecord,
  canonicalJson,
  decideUnreachable,
  type Measurement,
  preciseViolations,
  rankCandidates,
  readingAttributes,
  specDigestOf,
  topUpMeasures,
  usableMeasurements,
  validateLevelContent,
  WAVE_SIZE,
  waveMeasures,
} from "../../src/server/index.ts";
import {
  Board,
  coreFor,
  createPlayerPolicy,
  DEFAULT_PLAYER,
  drawN,
  drawTargets,
  gameSeeds,
  meanSeatsOf,
  PALETTE,
  Player,
  readLevel,
  resolveSpec,
  type SpecInput,
  STREAMS,
  specPreset,
} from "../../src/shared/index.ts";
import { attributeProblems } from "./support/attributes.ts";
import { artworkInput, childPlayer, contentOf, reportOf, rewrite, runMake } from "./support/make.ts";

const cat = artworkInput("s17x18", "猫");
const easy = specPreset("easy");
/** A target no 17×18 level reaches (L2 win rate pinned at 0, no intro override): every candidate misses. */
const never: SpecInput = { ...specPreset("hard"), key: "never", targets: { l2_win_rate: [0, 0] }, by_size: {} };
/** A spec as Job params (JSON, mutable tuples). */
const json = (spec: SpecInput) => JSON.parse(JSON.stringify(spec));
const keysOf = (submitted: readonly FakeSubmittedChild[], type?: string) =>
  submitted.filter((c) => type === undefined || c.type === type).map((c) => c.callKey);
const bytesOf = (output: { items: readonly { content: { bytes: Uint8Array }; report?: { bytes: Uint8Array } }[] }) =>
  output.items.map((i) => [Buffer.from(i.content.bytes).toString(), Buffer.from(i.report?.bytes ?? []).toString()]);

const sectionOf = (output: Parameters<typeof reportOf>[0], title: string, index = 0) => {
  const section = reportOf(output, index).blocks.find((block) => block.title === title);
  if (section?.kind !== "SECTION") throw new Error(`report section missing: ${title}`);
  return section.blocks as ReturnType<typeof reportOf>["blocks"];
};

async function failureOf(promise: Promise<unknown>): Promise<GameFailure> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  if (!(error instanceof GameFailure)) throw new Error(`expected a GameFailure, got ${String(error)}`);
  return error;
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
    const bad = admitLevel(cat.content, { ...easy, targets: { l2_win_rate: [0.8, 0.7] } }, 7n);
    expect(bad).toMatchObject({ ok: false, code: "BEAD_BUS2_SPEC_INVALID" });
    expect(!bad.ok && bad.detail).toMatch(/targets\.l2_win_rate：targets\.l2_win_rate 下限 0\.8 大于上限 0\.7/);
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
    // The L2 target has no prior criterion: admission never judges unreachability (ceiling_dock is for the report).
    expect(a).not.toHaveProperty("unreachable");
    expect(a.features.ceilingDock).toBeGreaterThanOrEqual(1);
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
    expect(specDigestOf(easy)).not.toBe(specDigestOf(specPreset("regular")));
    expect(canonicalJson({ b: 1, a: [2, { d: undefined, c: 3 }] })).toBe('{"a":[2,{"c":3}],"b":1}');
  });
});

describe("unreachable strategies (R19)", () => {
  test("nearest emits and says how far the nearest candidate is; reject and downgrade are registered, not implemented", () => {
    const input = { target: 0.6, tolerance: 0.05, interval: [0.5, 0.75] as const, nearest: 0.8125 };
    expect(decideUnreachable("nearest", input)).toEqual({
      action: "emit",
      note: "全部候选都没命中：L2 胜率目标点 0.6（区间 [0.5, 0.75]，容差 0.05），最近候选精测 0.813，偏易；按 nearest 落件",
    });
    expect(decideUnreachable("nearest", { ...input, nearest: 0.3 })).toMatchObject({
      note: expect.stringMatching(/最近候选精测 0\.3，偏难/),
    });
    expect(decideUnreachable("nearest", { ...input, nearest: null })).toMatchObject({
      note: expect.stringMatching(/最近候选没有精测读数/),
    });
    for (const policy of ["reject", "downgrade"] as const)
      expect(decideUnreachable(policy, input)).toEqual({
        action: "fail",
        code: "BEAD_BUS2_SPEC_INVALID",
        detail: `不可达策略 ${policy} 尚未实现（首版只有 nearest）`,
      });
  });
});

describe("ranking and measuring (pure)", () => {
  const spec = resolveSpec(easy, "s17x18");
  const targets = { l2_win_rate: 0.95 };
  const built = (index: number, loss: number, extra: Partial<Extract<BuildRecord, { status: "BUILT" }>> = {}) =>
    ({
      index,
      status: "BUILT",
      layout: "peel_round_robin",
      start: 0,
      starts: 1,
      columns: [[{ color: "a", seats: 3 }]],
      witness: [0],
      quick: { wins: 64, games: 64 },
      extra: null,
      loss,
      direction: loss === 0 ? "on" : "easy",
      reached: loss === 0,
      base_loss: loss,
      evaluations: 1,
      retractions: { unsolvable: 0, budget_exhausted: 0, constraint: 0, loss_up: 0, crossed: 0 },
      extra_tests: 0,
      hard_ends: 0,
      cache: { visits: 10, misses: 5 },
      dock_checks: { replayed: 1, solved: 0, infeasible: 0, budget: 0 },
      trace: [],
      violations: [],
      ...extra,
    }) as BuildRecord;
  const measured = (
    index: number,
    l2: number,
    info: { blind_steps?: number | null; dock_pressure?: number | null } = {},
  ): Measurement => ({
    index,
    status: "SOLVED",
    readings: {
      dock_pressure: info.dock_pressure === undefined ? 1 : info.dock_pressure,
      critical: 0,
      decisions: 1,
      fatal_share: 0,
      trap_depth: null,
      trap_depth_max: null,
      blind_steps: info.blind_steps === undefined ? 0 : info.blind_steps,
      l1: { wins: l2, games: 100 },
      l2: { wins: l2, games: 100 },
      p_greedy: 1,
      p_rand: 1,
      p_rand_exact: true,
      states: 10,
    },
    exact: info.dock_pressure !== null,
    deep: null,
  });

  test("a hit is a precise L2 inside the spec interval, even off the target point; outside the interval is a miss", () => {
    const wide = { ...spec, target: [0.5, 0.75] as const };
    const point = { l2_win_rate: 0.7 };
    // 0.52 is inside the interval but farther than ε from the target point: a hit only by the interval rule.
    expect(Math.abs(0.52 - point.l2_win_rate)).toBeGreaterThan(wide.tolerance);
    const ranked = rankCandidates(
      [built(0, 0), built(1, 0)],
      new Map<number, Measurement>([
        [0, measured(0, 48)],
        [1, measured(1, 52)],
      ]),
      point,
      wide,
    );
    expect(ranked.map((r) => [r.build.index, r.hit])).toEqual([
      [1, true],
      [0, false],
    ]);
  });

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
      [0, measured(0, 70)], // precise miss: |0.7 − 0.95| − 0.05 = 0.2 → loss 2
      [1, measured(1, 93)], // precise hit
      [4, measured(4, 80)], // precise miss: loss 1
    ]);
    const ranked = rankCandidates(builds, measurements, targets, spec);
    expect(ranked.map((r) => [r.build.index, r.hit, r.precise !== null, r.loss])).toEqual([
      [1, true, true, 0],
      [4, false, true, ranked[1]?.loss],
      [0, false, true, ranked[2]?.loss],
      [5, false, false, 0.05],
    ]);
    expect(ranked[1]?.loss).toBeCloseTo((0.95 - 0.8 - spec.tolerance) / spec.scale, 9);
    expect(ranked[2]?.loss).toBeCloseTo((0.95 - 0.7 - spec.tolerance) / spec.scale, 9);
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
    const some = new Map([[2, measured(2, 90)]]);
    expect(topUpMeasures(builds, some, 3, spec)).toEqual([1, 0]);
    expect(topUpMeasures(builds, some, 1, spec)).toEqual([]);
  });

  test("reading attributes: rates to three decimals, unknown readings absent, L3 and info gap only from a deep measure", () => {
    const m = measured(0, 61, { dock_pressure: null });
    const attrs = readingAttributes(m);
    expect(attrs).toMatchObject({ l2_win_rate: 0.61, l2_games: 100, l1_win_rate: 0.61, decisions: 1, fatal_share: 0 });
    expect(attrs).not.toHaveProperty("l2_step_error");
    expect(attrs).not.toHaveProperty("p_greedy");
    expect(attrs).not.toHaveProperty("p_rand");
    expect(attrs).not.toHaveProperty("dock_pressure");
    expect(attrs).not.toHaveProperty("trap_depth");
    expect(attrs).not.toHaveProperty("l3_win_rate");
    const deep = readingAttributes({ ...m, deep: { l3: { wins: 20, games: 32 }, l3_full: { wins: 30, games: 32 } } });
    expect(deep).toMatchObject({ l3_win_rate: 0.625, info_gap: 0.313 });
    expect(readingAttributes(null)).toEqual({});
  });

  test("precise re-check of the hard constraints (R41): blind steps and dock slack; unknown counts as broken", () => {
    const blindMax = spec.blindMax as number;
    const most = 5 - (spec.dockSlackMin as number);
    const builds = [built(0, 0.3), built(1, 0.2)];
    const tight = measured(1, 90, { dock_pressure: most + 1 });
    const blind = measured(0, 90, { blind_steps: blindMax + 1 });
    expect(preciseViolations(tight, spec)).toEqual([
      `车位压力 ${most + 1} > ${most}（dock_slack_min ${spec.dockSlackMin}）`,
    ]);
    expect(preciseViolations(blind, spec)).toEqual([`盲发步数 ${blindMax + 1} > blind_max ${blindMax}`]);
    expect(preciseViolations(measured(0, 90, { dock_pressure: null, blind_steps: null }), spec)).toEqual([
      `盲发步数未知，无法确认 ≤ blind_max ${blindMax}`,
      `车位压力未知，无法确认 ≤ ${most}（dock_slack_min ${spec.dockSlackMin}）：缺少对应规格的单点证明`,
    ]);
    expect(preciseViolations(measured(0, 90, { dock_pressure: most }), spec)).toEqual([]);
    const unknownDock = measured(0, 90, { dock_pressure: null });
    const proof = { docks: most, status: "FEASIBLE", nodes: 0, replayed: true } as const;
    expect(preciseViolations({ ...unknownDock, dock_proof: proof }, spec)).toEqual([]);
    expect(preciseViolations({ ...tight, dock_proof: proof }, spec)[0]).toContain("车位压力");
    expect(preciseViolations({ ...unknownDock, dock_proof: { ...proof, docks: most + 1 } }, spec)[0]).toContain(
      "缺少对应规格的单点证明",
    );
    expect(
      preciseViolations(
        { ...unknownDock, dock_proof: { docks: most, status: "BUDGET_EXHAUSTED", nodes: 200_000 } },
        spec,
      )[0],
    ).toContain("单点复核用完");
    expect(
      preciseViolations({ ...unknownDock, dock_proof: { docks: most, status: "INFEASIBLE", nodes: 10 } }, spec)[0],
    ).toContain("已证不可解");
    expect(
      preciseViolations({ ...measured(0, 90, { dock_pressure: null, blind_steps: null }), dock_proof: proof }, spec),
    ).toEqual([`盲发步数未知，无法确认 ≤ blind_max ${blindMax}`]);
    const measurements = new Map([[1, tight]]);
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
      expect(c.params).toMatchObject({
        player: { config: DEFAULT_PLAYER },
        limits: { evaluations: 300, patience: 15, games: 64, extraGames: 192, sequential: false },
      });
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
      base_blind: 0,
    });
    for (const retired of [
      "spec_downgraded",
      "unreachable_policy",
      "target_l2_win_rate",
      "loss",
      "ceiling_dock",
      "l2_step_error",
      "p_greedy",
      "p_rand",
      "p_rand_exact",
    ])
      expect(attributes).not.toHaveProperty(retired);
    const generation = sectionOf(run.output, "生成方式");
    const point = generation[0]?.rows.find((row: { label: string }) => row.label === "本次搜索目标点");
    const expectedPoint = drawTargets(resolveSpec(easy, "s17x18"), 7n).l2_win_rate;
    expect(point?.value).toBe(`${Math.round(expectedPoint * 100)}%`);
    expect(attributes.steps).toBe(attributes.cars);
    expect(typeof attributes.l2_win_rate).toBe("number");
    expect(typeof attributes.l1_win_rate).toBe("number");
    expect(attributes.l2_games).toBeGreaterThan(0);
    expect(attributes).not.toHaveProperty("l3_win_rate");
    expect(attributes).not.toHaveProperty("info_gap");
    expect(typeof attributes.spec_hit).toBe("boolean");
    const acceptance = sectionOf(run.output, "规格验收");
    const comparison = acceptance[0];
    expect(comparison?.columns.map((column: { key: string }) => column.key)).toEqual([
      "metric",
      "requirement",
      "measured",
      "verdict",
    ]);
    expect(comparison?.rows.map((row: { metric: string }) => row.metric)).toEqual([
      "L2 模拟胜率",
      "车位余量",
      "盲发步数",
    ]);
    expect(comparison?.rows[0].requirement).toBe("90%–100%（含端点）");
    expect(comparison?.rows[0].measured).toContain(`/ ${attributes.l2_games} 局`);
    expect(comparison?.rows[1]).toMatchObject({
      requirement: "至少 2 位",
      measured: `余 ${5 - Number(attributes.dock_pressure)} 位（最少需 ${attributes.dock_pressure} 位，共 5 位）`,
      verdict: "满足",
    });
    expect(comparison?.rows[2]).toMatchObject({
      requirement: "最多 1 步",
      measured: `${attributes.blind_steps} 步`,
      verdict: "满足",
    });
    const diagnostic = sectionOf(run.output, "出关诊断");
    const candidates = diagnostic.find((block) => block.title === "候选");
    expect(candidates?.rows).toHaveLength(8);
    expect(candidates?.rows.filter((row: { chosen: string }) => row.chosen === "是")).toHaveLength(1);
    expect(diagnostic.find((block) => block.title === "加难轨迹（选中候选被接受的操作）")?.rows[0]).toMatchObject({
      op: "基础关",
    });
    expect(JSON.stringify(diagnostic)).toContain("画作属性 fidelity 是规整时的像素口径（像素一致率）");
    expect(JSON.stringify(diagnostic)).toContain("随机胜率");
    expect(JSON.stringify(diagnostic)).toMatch(/全枚举|蒙特卡洛估计/);
  });

  test("candidates = 1: a single build child, no picking among many", async () => {
    const run = await runMake({ spec: "easy", seed: 7, candidates: 1 }, cat);
    expect(keysOf(run.submitted, "bead_bus2.level_build")).toEqual(["build:0"]);
    expect(keysOf(run.submitted, "bead_bus2.level_measure")).toEqual(["measure:0"]);
    expect(run.output.items[0]?.attributes.title).toBe("猫·easy·#0");
    expect(sectionOf(run.output, "出关诊断").find((block) => block.title === "候选")?.rows).toHaveLength(1);
  });

  test("waves of 8: ten candidates that never hit run as 8 + 2, then stop as used up", async () => {
    const run = await runMake({ spec: json(never), seed: 7, candidates: 10, search: { evaluations: 1 } }, cat, {
      children: childPlayer({}),
    });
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
    expect(sectionOf(run.output, "出关诊断").find((block) => block.title === "停止原因")?.entries[0]).toMatch(
      /^候选用完（构造了 10 个），补测 \d+ 个$/,
    );
  });

  test("count 3 of 4 candidates gives three different measured levels, best first", async () => {
    const run = await runMake({ spec: "easy", seed: 7, candidates: 4, count: 3 }, cat);
    expect(run.output.items).toHaveLength(3);
    expect(new Set(run.output.items.map((i) => Buffer.from(i.content.bytes).toString())).size).toBe(3);
    const losses = run.output.items.map((_, index) => {
      const diagnostic = sectionOf(run.output, "出关诊断", index);
      const selected = diagnostic.find((block) => block.title === "选中候选");
      return Number(selected?.blocks[0]?.rows.find((row: { label: string }) => row.label === "排序损失")?.value);
    });
    expect([...losses].sort((a, b) => a - b)).toEqual(losses);
    for (const item of run.output.items) expect(item.attributes.readings_exact).toBe(true);
    const selected = sectionOf(run.output, "出关诊断", 1).find((block) => block.title === "选中候选");
    expect(selected?.blocks[0]?.rows.find((row: { label: string }) => row.label === "排序名次")).toEqual({
      label: "排序名次",
      value: 2,
    });
  });

  test("the same parameters make the same bytes; without a seed the Job's own seed is used", async () => {
    const a = await runMake({ spec: "easy", seed: 11, candidates: 2 }, cat);
    const b = await runMake({ spec: "easy", seed: 11, candidates: 2 }, cat);
    expect(bytesOf(b.output)).toEqual(bytesOf(a.output));
    const own = await runMake({ spec: "easy", candidates: 1 }, cat, { seed: 1234 });
    expect(own.output.items[0]?.attributes.seed).toBe(1234);
    expect(own.submitted[0]?.params.candidate_seed).toBe(STREAMS.candidate(1234n, 0).toString());
  });

  test("an inline spec and a nearest override reach admission; unsupported mechanisms fail before any child", async () => {
    const spec = JSON.parse(JSON.stringify({ ...withColors(easy, [2, 2]), key: "mine" }));
    const inline = await runMake({ spec, seed: 7, candidates: 1, on_unreachable: "nearest" }, cat);
    expect(inline.output.items[0]?.attributes).toMatchObject({ spec_key: "mine", colors: 2 });
    let submitted: readonly FakeSubmittedChild[] = [];
    const unsupported = {
      ...spec,
      structure: { ...spec.structure, mechanisms: { ...spec.structure.mechanisms, freeze: [0, 1] } },
    };
    const failure = await failureOf(
      runMake({ spec: unsupported, seed: 7 }, cat, { onSubmitted: (s) => (submitted = s) }),
    );
    expect([failure.code, failure.detail]).toEqual([
      "BEAD_BUS2_SPEC_INVALID",
      "structure.mechanisms：机制尚未实现：P1 的规格机制数量只能为 [0, 0]",
    ]);
    expect(submitted).toEqual([]);
  });

  test("nearest when no candidate hits: all candidates run, the level is marked unreachable and missed", async () => {
    const run = await runMake({ spec: json(never), seed: 7, candidates: 3 }, cat);
    expect(keysOf(run.submitted, "bead_bus2.level_build")).toEqual(["build:0", "build:1", "build:2"]);
    expect(run.output.items[0]?.attributes).toMatchObject({ spec_hit: false });
    const target = sectionOf(run.output, "出关诊断");
    expect(target.find((block) => block.title === "不可达（nearest）")?.entries[0]).toMatch(
      /^全部候选都没命中：L2 胜率目标点 0（区间 \[0, 0\]，容差 [\d.]+），最近候选精测 [\d.]+，偏易；按 nearest 落件$/,
    );
  });
});

describe("configurable player and sampling", () => {
  const player = { strategy: "uniform" } as const;

  test("validates strategy-specific options and bounds budgets", () => {
    const params = { artwork: "01J0RWF4G5QYEXXRMC859B9J83", spec: "easy" };
    expect(levelMake.params.parse({ ...params, player: { strategy: "lookahead", depth: 1 } })).toMatchObject({
      player: { strategy: "lookahead", depth: 1, temperature: 0.5, free_dock_weight: 1 },
    });
    for (const config of [
      { player: { strategy: "uniform", depth: 1 } },
      { player: { strategy: "lookahead", depth: 3 } },
      { player: { strategy: "lookahead", temperature: 0 } },
      { player: { strategy: "lookahead", free_dock_weight: Infinity } },
      { player: { strategy: "unknown" } },
      { sampling: { quick_games: 257 } },
      { sampling: { precise_games: 2049 } },
      { search: { evaluations: 601 } },
      { search: { strategy: "unknown" } },
    ]) {
      expect(levelMake.params.safeParse({ ...params, ...config }).success).toBe(false);
    }
  });

  test("the actual build and experiment use the selected policy, while formal L2 remains independently reproducible", async () => {
    const input = {
      spec: "easy",
      seed: 7,
      player,
      search: { strategy: "weighted", evaluations: 1, patience: 3 },
      sampling: { quick_games: 12, extra_games: 16, precise_games: 22 },
    } as const;
    const actualChild = childPlayer({});
    const results = new Map<string, Record<string, unknown>>();
    const run = await runMake(input, cat, {
      children: async (child) => {
        const result = await actualChild(child);
        if (result.state === "SUCCEEDED") results.set(child.callKey, result.result as Record<string, unknown>);
        return result;
      },
    });
    const [build, measure] = run.submitted;
    expect(build?.params).toMatchObject({
      player: { config: player, version: expect.any(String) },
      limits: { strategy: "weighted", evaluations: 1, patience: 3, games: 12, extraGames: 16 },
    });
    expect(measure?.params).toMatchObject({
      experiment: { player: { config: player, version: expect.any(String) }, games: 22 },
      official: { player: { config: DEFAULT_PLAYER }, games: 512 },
    });
    const parsed = readLevel(
      contentOf(run.output),
      PALETTE.map((p) => p.hex),
    );
    if (!parsed.ok) throw new Error(parsed.problems.join("; "));
    const { artwork, columns, levelSeed } = parsed.level;
    const core = coreFor(Board.of({ ...artwork, columns }));
    const candidate = BigInt(levelSeed);
    const reproduce = (p: typeof player | typeof DEFAULT_PLAYER, kind: "play" | "measure", games: number) => ({
      wins: new Player(core, createPlayerPolicy(p, meanSeatsOf(core))).play(gameSeeds(candidate, kind, games), 0, games)
        .wins,
      games,
    });
    const official = reproduce(DEFAULT_PLAYER, "measure", 512);
    expect(results.get("build:0")).toMatchObject({ quick: reproduce(player, "play", 12), evaluations: 1 });
    expect(results.get("measure:0")).toMatchObject({
      experiment: reproduce(player, "measure", 22),
      readings: { l2: official },
    });
    expect(run.output.items[0]?.attributes).toMatchObject({
      l2_games: 512,
      l2_win_rate: Math.round((official.wins / official.games) * 1000) / 1000,
      spec_hit: official.wins / official.games >= 0.9,
    });
    const report = JSON.stringify(reportOf(run.output));
    expect(report).toContain("uniform@");
    expect(report).toContain("实验精测胜率");
    expect(report).toContain("weighted ·");
    expect(report).toContain(" / 22 局");
    const next = await runMake(input, cat, { children: actualChild });
    expect(bytesOf(next.output)).toEqual(bytesOf(run.output));
  });

  test("an alternate robot cannot screen out a formal hit with a quick miss", async () => {
    const children = rewrite(
      (child, result) =>
        child.type === "bead_bus2.level_build"
          ? { ...result, reached: child.callKey === "build:0" }
          : {
              ...result,
              experiment: { wins: child.callKey === "measure:0" ? 512 : 0, games: 512 },
              readings: {
                ...(result.readings as object),
                l2: { wins: child.callKey === "measure:0" ? 100 : 500, games: 512 },
              },
            },
      childPlayer({ evaluations: 1 }),
    );
    const run = await runMake({ spec: "easy", seed: 7, player, candidates: 2 }, cat, { children });
    expect(keysOf(run.submitted, "bead_bus2.level_measure")).toEqual(["measure:0", "measure:1"]);
    expect(run.output.items[0]?.attributes).toMatchObject({ title: "猫·easy·#1", spec_hit: true });
  });

  test("an experimental quick score cannot substitute for an unavailable official measurement", async () => {
    const children = rewrite((child, result) =>
      child.type === "bead_bus2.level_measure"
        ? { ...result, status: "BUDGET_EXHAUSTED", readings: null, exact: false }
        : result,
    );
    const error = await failureOf(runMake({ spec: "easy", seed: 7, player }, cat, { children }));
    expect(error).toMatchObject({ code: "BEAD_BUS2_READINGS_UNKNOWN" });
    expect(error.detail).toMatch(/正式挑选的 L2 读数[\s\S]*候选 0：BUDGET_EXHAUSTED/);
  });
});

describe("hits come only from measurements", () => {
  test("a measured proof of required dock slack admits the level without fabricating its minimum", async () => {
    const children = rewrite((child, result) =>
      child.type === "bead_bus2.level_measure"
        ? {
            ...result,
            exact: false,
            readings: { ...(result.readings as object), dock_pressure: null, l2: { wins: 500, games: 512 } },
            dock_proof: { docks: child.params.dock_limit, status: "FEASIBLE", nodes: 0, replayed: true },
          }
        : result,
    );
    const run = await runMake({ spec: "easy", seed: 7 }, cat, { children });
    expect(run.submitted.find((c) => c.type === "bead_bus2.level_measure")?.params.dock_limit).toBe(3);
    const attributes = run.output.items[0]?.attributes;
    expect(attributes).toMatchObject({ spec_hit: true, l2_games: 512, readings_exact: false });
    expect(attributes).not.toHaveProperty("dock_pressure");
    const rows = sectionOf(run.output, "规格验收")[0]?.rows;
    expect(rows).toContainEqual(
      expect.objectContaining({
        metric: "车位余量",
        measured: "已证明至少余 2 位，最少所需车位数未知",
        verdict: "满足",
      }),
    );
  });

  test("report facts use compact tables and keep root and candidate seeds as original text", async () => {
    const seed = 1234567;
    const run = await runMake({ spec: "easy", seed, candidates: 1 }, cat);
    const flatten = (blocks: readonly ReportBlock[]): readonly ReportBlock[] =>
      blocks.flatMap((block) => (block.kind === "SECTION" ? [block, ...flatten(block.blocks)] : [block]));
    expect(flatten(reportOf(run.output).blocks).some((block) => block.kind === "METRIC")).toBe(false);
    const diagnostic = sectionOf(run.output, "出关诊断");
    const seedRow = diagnostic[0]?.rows.find((row: { label: string }) => row.label === "根种子");
    expect(seedRow).toEqual({ label: "根种子", value: String(seed) });
    const selected = diagnostic.find((block) => block.title === "选中候选");
    const candidateSeed = selected?.blocks[0]?.rows.find((row: { label: string }) => row.label === "候选子流种子");
    expect(candidateSeed).toEqual({ label: "候选子流种子", value: STREAMS.candidate(BigInt(seed), 0).toString() });
    const artwork = diagnostic.find((block) => block.title === "画作与车队");
    for (const table of [diagnostic[0], selected?.blocks[0], artwork?.blocks[0]]) {
      expect(table).toMatchObject({
        kind: "TABLE",
        columns: [
          { key: "label", label: "项目" },
          { key: "value", label: "值" },
        ],
      });
      expect(table.rows.length).toBeGreaterThan(0);
      for (const row of table.rows) expect(Object.keys(row)).toEqual(["label", "value"]);
    }
    const generation = sectionOf(run.output, "生成方式");
    for (const table of generation) {
      expect(table).toMatchObject({
        kind: "TABLE",
        columns: [
          { key: "category", label: "类别", format: "TAG", tags: ["任务参数", "策略", "内部超参数"] },
          { key: "label", label: "项目" },
          { key: "value", label: "值" },
        ],
      });
    }
    expect(generation[0]?.rows).toContainEqual({ category: "策略", label: "排布策略", value: "剥层轮流分列" });
    expect(generation[0]?.rows).toContainEqual({ category: "任务参数", label: "候选上限", value: 1 });
    expect(generation[1]?.rows).toContainEqual({ category: "内部超参数", label: "精测 L2 计划局数", value: 512 });
    expect(sectionOf(run.output, "其他实测")[0]).not.toHaveProperty("title");
  });

  test("the report puts acceptance before generation and diagnostics", async () => {
    const run = await runMake({ spec: "easy", seed: 7, candidates: 1 }, cat);
    expect(reportOf(run.output).blocks.map((block) => [block.kind, block.title])).toEqual([
      ["SECTION", "规格验收"],
      ["SECTION", "生成方式"],
      ["SECTION", "其他实测"],
      ["SECTION", "出关诊断"],
    ]);
  });

  test.each([256, 384])("an interval endpoint of %i wins is accepted even with positive search loss", async (wins) => {
    const regular: SpecInput = { ...specPreset("regular"), by_size: {}, tolerance: { l2_win_rate: 0 } };
    const endpoint = rewrite((child, result) =>
      child.type === "bead_bus2.level_measure"
        ? { ...result, readings: { ...(result.readings as object), l2: { wins, games: 512 } } }
        : result,
    );
    const run = await runMake({ spec: json(regular), seed: 7, candidates: 1 }, cat, { children: endpoint });
    expect(run.output.items[0]?.attributes).toMatchObject({ spec_hit: true, l2_win_rate: wins / 512 });
    const acceptance = sectionOf(run.output, "规格验收");
    expect(acceptance[0]?.title).toBe(`${regular.title} · regular · 命中`);
    expect(acceptance[0]?.rows[0]).toMatchObject({
      metric: "L2 模拟胜率",
      verdict: "命中区间",
    });
    expect(JSON.stringify(acceptance)).not.toContain("偏易");
    expect(JSON.stringify(acceptance)).not.toContain("偏难");
    const selected = sectionOf(run.output, "出关诊断").find((block) => block.title === "选中候选");
    expect(selected?.blocks[0]?.rows.find((row: { label: string }) => row.label === "排序损失")?.value).toBeGreaterThan(
      0,
    );
  });

  test.each([
    [4999, "偏难"],
    [7501, "偏易"],
  ] as const)("acceptance uses %i / 10000 before rounding the product attribute", async (wins, direction) => {
    const regular: SpecInput = { ...specPreset("regular"), by_size: {} };
    const outside = rewrite((child, result) =>
      child.type === "bead_bus2.level_measure"
        ? { ...result, readings: { ...(result.readings as object), l2: { wins, games: 10000 } } }
        : result,
    );
    const run = await runMake({ spec: json(regular), seed: 7, candidates: 1 }, cat, { children: outside });
    expect(run.output.items[0]?.attributes).toMatchObject({
      spec_hit: false,
      l2_win_rate: Math.round((wins / 10000) * 1000) / 1000,
    });
    const acceptance = sectionOf(run.output, "规格验收");
    expect(acceptance[0]?.title).toBe(`${regular.title} · regular · 未命中 · ${direction}`);
    const l2 = acceptance[0]?.rows[0];
    expect(l2.verdict).toBe(direction);
    expect(l2.measured).toContain(`${wins} / 10000`);
    expect(l2.measured).toContain(`${wins / 100}%`);
  });

  test("the report distinguishes a missing reading and partial production from their planned counts", async () => {
    const unknown = rewrite((child, result) => {
      if (child.callKey === "build:1")
        return { index: 1, status: "READINGS_UNKNOWN", detail: "车位余量未知", evaluations: 1 };
      if (child.type === "bead_bus2.level_measure")
        return { ...result, status: "BUDGET_EXHAUSTED", readings: null, exact: false };
      return result;
    });
    const run = await runMake({ spec: "easy", seed: 7, candidates: 2, count: 2 }, cat, { children: unknown });
    expect(run.output.items).toHaveLength(1);
    expect(run.output.items[0]?.attributes).toMatchObject({ spec_hit: false });
    expect(run.output.items[0]?.attributes).not.toHaveProperty("l2_win_rate");
    expect(sectionOf(run.output, "生成方式")[0]?.rows).toEqual(
      expect.arrayContaining([
        { category: "任务参数", label: "候选上限", value: 2 },
        { category: "实际用量", label: "已尝试候选数", value: 2 },
        { category: "实际用量", label: "返回精测结果的候选数（含无读数）", value: 1 },
        { category: "实际用量", label: "可用精测数（有读数且通过复核）", value: 0 },
        { category: "任务参数", label: "目标产出数", value: 2 },
        { category: "实际用量", label: "最终选中数", value: 1 },
      ]),
    );
    const acceptance = sectionOf(run.output, "规格验收");
    expect(acceptance[0]?.title).toBe("轻松 · easy · 无法确认");
    const rows = acceptance[0]?.rows;
    expect(rows).toHaveLength(3);
    for (const row of rows) expect(row.verdict).toBe("无法确认");
    expect(JSON.stringify(acceptance.find((block) => block.title === "测量说明"))).toContain("预算");
  });

  test("disabled hard constraints are distinguished from missing measurements", async () => {
    const unconstrained: SpecInput = {
      ...easy,
      structure: { ...easy.structure, blind_max: null, dock_slack_min: null },
      by_size: {},
    };
    const unknown = rewrite((child, result) =>
      child.type === "bead_bus2.level_measure"
        ? { ...result, status: "BUDGET_EXHAUSTED", readings: null, exact: false }
        : result,
    );
    const run = await runMake({ spec: json(unconstrained), seed: 7, candidates: 1 }, cat, { children: unknown });
    const rows = sectionOf(run.output, "规格验收")[0]?.rows;
    expect(rows[0]).toMatchObject({ metric: "L2 模拟胜率", verdict: "无法确认" });
    expect(rows.slice(1).map((row: { verdict: string }) => row.verdict)).toEqual(["不约束", "不约束"]);
  });

  test("a quick hit measured off the target is not a hit; the conclusion says the L2 win rate and which way", async () => {
    const off = rewrite((child, result) =>
      child.type === "bead_bus2.level_measure"
        ? { ...result, readings: { ...(result.readings as object), l2: { wins: 0, games: 512 } } }
        : child.type === "bead_bus2.level_build" && result.status === "BUILT"
          ? { ...result, loss: 0, direction: "on", reached: true }
          : result,
    );
    const run = await runMake({ spec: "easy", seed: 7, candidates: 2 }, cat, { children: off });
    // Every reached candidate of the wave was measured; none hit, so no top-up is needed (count 1).
    expect(keysOf(run.submitted, "bead_bus2.level_measure")).toEqual(["measure:0", "measure:1"]);
    expect(run.output.items[0]?.attributes).toMatchObject({
      spec_hit: false,
      l2_win_rate: 0,
    });
    const acceptance = sectionOf(run.output, "规格验收");
    expect(acceptance[0]?.title).toBe("轻松 · easy · 未命中 · 偏难");
    const l2 = acceptance[0]?.rows[0];
    expect(l2).toMatchObject({ metric: "L2 模拟胜率", verdict: "偏难" });
    expect(l2.measured).toContain("0%");
    expect(l2.measured).toContain("512");
  });

  test("a measurement on the target is a hit: the run stops at the wave boundary with HITS", async () => {
    let target = 0;
    const onTarget = rewrite((child, result) => {
      if (child.type === "bead_bus2.level_build")
        target = (child.params.targets as { l2_win_rate: number }).l2_win_rate;
      if (child.type !== "bead_bus2.level_measure") return result;
      return {
        ...result,
        readings: { ...(result.readings as object), l2: { wins: Math.round(target * 400), games: 400 } },
      };
    });
    const run = await runMake({ spec: "easy", seed: 7, candidates: 16 }, cat, { children: onTarget });
    expect(keysOf(run.submitted, "bead_bus2.level_build")).toHaveLength(8);
    expect(run.output.items[0]?.attributes).toMatchObject({
      spec_hit: true,
      l2_win_rate: target,
      l2_games: 400,
    });
    expect(run.output.items[0]?.attributes).not.toHaveProperty("unreachable_policy");
    const acceptance = sectionOf(run.output, "规格验收")[0];
    expect(acceptance?.title).toBe("轻松 · easy · 命中");
    expect(acceptance?.rows[0].measured).toContain("/ 400 局");
    const generation = sectionOf(run.output, "生成方式");
    expect(generation[0]?.rows).toEqual(
      expect.arrayContaining([
        { category: "任务参数", label: "候选上限", value: 16 },
        { category: "实际用量", label: "已尝试候选数", value: 8 },
        {
          category: "实际用量",
          label: "返回精测结果的候选数（含无读数）",
          value: keysOf(run.submitted, "bead_bus2.level_measure").length,
        },
      ]),
    );
    expect(generation.find((block) => block.title === "搜索与测量口径")?.rows).toContainEqual({
      category: "内部超参数",
      label: "精测 L2 计划局数",
      value: 512,
    });
    const diagnostics = sectionOf(run.output, "出关诊断");
    expect(diagnostics.find((block) => block.title === "候选")?.rows).toContainEqual(
      expect.objectContaining({ chosen: "是", measured: "是（求解类读数齐全）" }),
    );
    expect(diagnostics.find((block) => block.title === "停止原因")?.entries[0]).toMatch(
      /^精测命中 \d+ 个，达到产出数（构造了 8 个候选）$/,
    );
  });
});

describe("failures", () => {
  test("a precise hard constraint violation still refuses the candidate before making a product report", async () => {
    const violating = rewrite((child, result) =>
      child.type === "bead_bus2.level_measure"
        ? { ...result, readings: { ...(result.readings as object), dock_pressure: 4 } }
        : result,
    );
    const failure = await failureOf(runMake({ spec: "easy", seed: 7, candidates: 1 }, cat, { children: violating }));
    expect(failure.code).toBe("BEAD_BUS2_CONSTRAINT_UNMET");
    expect(failure.detail).toContain("车位压力 4 > 3（dock_slack_min 2）");
  });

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
    const reason = "第 0 个起点的基础关快档读数说不清：车位余量：D* = 3 的求解用完 20000 节点预算仍未判出可解与否";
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
