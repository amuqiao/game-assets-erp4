// 出关编排 `pixel_bus.level_make`（B2-0010，R19、R28–R32、R35、R37）：准入（规格校验、画作准入、取 N 与合并、L2 胜率
// 目标点；不判不可达）、挑选（只有精测能命中；排序键；精测复核盲发与车位余量）、每波精测与补测、一候选一个
// `level_build` 子 Job（调用键与参数稳定）、落件（属性全表、读回自检、报告）、不可达（全部候选没命中才按策略处理，
// nearest 跑满候选）、失败语义（规格不合法、画作不合格、全部构造失败、全部违反硬约束、子 Job 失败）。
// 子 Job 由 SDK 的 runJob 夹具按声明递归真实执行（真实的执行体与任务函数）；编排分支用最小合法画作，真实画作保留产出与机制回归，搜索上限由根参数 config.stop 控制。
import { createHash } from "node:crypto";
import { GameFailure, type ReportBlock, ReportBlockSchema, ReportDocumentSchema, reportProblems } from "@erp4/sdk";
import { attributeIssuesOf, type ChildCall, runProduction } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { levelMake, level as levelProduct, pixelBusGame } from "../../module.ts";
import {
  admitLevel,
  artworkPng,
  type BuildRecord,
  canonicalJson,
  effectiveSpecOf,
  type MeasuredRecord,
  type Measurement,
  missingReadings,
  preciseViolations,
  rankCandidates,
  readingAttributes,
  resolveMakeConfig,
  specDigestOf,
  topUpMeasures,
  unreachableNote,
  usableMeasurements,
  validateLevelContent,
  WAVE_SIZE,
  waveMeasures,
} from "../../src/server/index.ts";
import { DIFFICULTY_RULERS } from "../../src/server/registries.ts";
import { levelUsage } from "../../src/server/usage.ts";
import {
  DEFAULT_PATIENCE,
  drawN,
  drawTarget,
  MECHANISM_DENSITY,
  OP_MIX,
  PALETTE,
  quickPlan,
  resolveSpec,
  SKELETON_VERSION,
  type SpecInput,
  STREAMS,
  specPreset,
} from "../../src/shared/index.ts";
import { artworkInput, contentOf, reportOf, rewriting, runMake } from "./support/make.ts";
import { presetGrid } from "./support/presets.ts";

const l2 = DIFFICULTY_RULERS.get("l2");

const cat = artworkInput("s17x18", "猫");
// 编排分支只需三种颜色各两辆车，不需要真实画作的搜索空间。保留原猫图验证完整产出与机制传递。
const compact = artworkInput("s17x18", "猫", {
  width: 17,
  height: 18,
  rows: Array.from({ length: 18 }, (_, row) => (row >= 6 && row < 12 ? "...vvv.ttt.www..." : ".".repeat(17))),
});
const easy = specPreset("starter");
/**
 * The easy tier without the 17×18 difficulty override: the cat's base level wins every game (above the tier's 0.95), so
 * with one evaluation per candidate (no hardening) every candidate misses.
 */
const never: SpecInput = { ...specPreset("easy"), key: "never", by_size: {} };
const ONE_EVALUATION = { stop: { evaluations: 1 } } as const;
/** A spec as Job params (JSON, mutable tuples). */
const json = (spec: SpecInput) => JSON.parse(JSON.stringify(spec));
type Chart = Extract<ReportBlock, { kind: "CHART" }>;
const chartsOf = (output: Parameters<typeof reportOf>[0], index = 0): Chart[] => {
  const collect = (blocks: readonly ReportBlock[]): Chart[] =>
    blocks.flatMap((block) =>
      block.kind === "SECTION" ? collect(block.blocks) : block.kind === "CHART" ? [block] : [],
    );
  return collect(reportOf(output, index).blocks);
};
const keysOf = (submitted: readonly ChildCall[], type?: string) =>
  submitted.filter((c) => type === undefined || c.type === type).map((c) => c.callKey);
/** 按标题在整份报告里找一节（含嵌套的收起节），返回它的块。 */
/** ⑥ 挑选的候选图里「本件」那一点的悬停说明（快测、精测损失、名次与命中）；少于 2 个可画候选时没有图。 */
const chosenNote = (output: Parameters<typeof reportOf>[0], index = 0) =>
  chartsOf(output, index)
    .find((chart) => chart.title === "候选的精测胜率")
    ?.series.find((series) => series.name === "本件")?.points[0]?.note;
const noteLoss = (note: string | undefined) => Number(/精测损失 ([\d.]+)/.exec(note ?? "")?.[1]);

const sectionOf = (output: Parameters<typeof reportOf>[0], title: string, index = 0) => {
  const search = (blocks: ReturnType<typeof reportOf>["blocks"]): ReturnType<typeof reportOf>["blocks"] | undefined => {
    for (const block of blocks) {
      if (block.kind !== "SECTION") continue;
      if (block.title === title) return block.blocks;
      const inner = search(block.blocks);
      if (inner !== undefined) return inner;
    }
    return undefined;
  };
  const found = search(reportOf(output, index).blocks);
  if (found === undefined) throw new Error(`report section missing: ${title}`);
  return found;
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
  test("a spec with mechanisms is admitted (P2-14); an invalid one is refused with every problem", () => {
    expect(admitLevel(cat.content, specPreset("teach-freeze"), 7n)).toMatchObject({ ok: true });
    const badDensity: SpecInput = {
      ...easy,
      structure: {
        ...easy.structure,
        mechanisms: { density: [0.4, 0.6], weights: { freeze: 0, pair: 0, mystery: 0, tunnel: 0 } },
      },
    };
    expect(admitLevel(cat.content, badDensity, 7n)).toEqual({
      ok: false,
      code: "PIXEL_BUS_SPEC_INVALID",
      detail: [
        "structure.mechanisms.density：structure.mechanisms.density 应满足 0 ≤ 下限 ≤ 上限 ≤ 0.5，实际是 [0.4, 0.6]",
        "structure.mechanisms.weights：structure.mechanisms.weights 至少一项应大于 0",
      ].join("\n"),
    });
    const bad = admitLevel(cat.content, { ...easy, difficulty: { model: "l2", tier: "unknown_interval" } }, 7n);
    expect(bad).toMatchObject({ ok: false, code: "PIXEL_BUS_SPEC_INVALID" });
    expect(!bad.ok && bad.detail).toMatch(/^difficulty\.tier：难度模型 l2 没有难度区间 unknown_interval/);
  });

  test("an artwork that is not a preset size, or whose colors the spec cannot reach, is not admitted", () => {
    const odd = artworkPng({ width: 10, height: 10, rows: Array(10).fill("a".repeat(10)) });
    expect(admitLevel(odd, easy, 7n)).toEqual({
      ok: false,
      code: "PIXEL_BUS_ARTWORK_NOT_ADMITTED",
      detail: "画作 10×10 不是预设尺寸（17×18、24×28、30×32、38×42、38×52）",
    });
    expect(admitLevel(cat.content, withColors(easy, [4, 4]), 7n)).toEqual({
      ok: false,
      code: "PIXEL_BUS_ARTWORK_NOT_ADMITTED",
      detail: "画作 3 色，规格要求至少 4 色（只能往下合并、不能补色）",
    });
    expect(admitLevel(Uint8Array.of(1), easy, 7n)).toMatchObject({
      ok: false,
      code: "PIXEL_BUS_ARTWORK_NOT_ADMITTED",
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
    const resolved = resolveSpec(withColors(easy, [2, 2]), "s17x18", l2);
    expect(a.target).toBe(drawTarget(resolved.difficulty, 7n));
    expect(a.resolved).toEqual(resolved);
    // The L2 target has no prior criterion: admission never judges unreachability (ceiling_dock is for the report).
    expect(a).not.toHaveProperty("unreachable");
    expect(a.features.ceilingDock).toBeGreaterThanOrEqual(1);
    // Without a color range N is the artwork's own color count: no merge (R44); the same seed gives the same result.
    const free = admitLevel(cat.content, easy, 7n);
    if (!free.ok) throw new Error(free.detail);
    expect([free.admission.nRange, free.admission.n, free.admission.merges]).toEqual([[3, 3], 3, []]);
    expect(drawN(resolveSpec(easy, "s17x18", l2), 3, 7n)).toEqual({ ok: true, n: 3, range: [3, 3] });
    expect(admitLevel(cat.content, easy, 7n)).toEqual(free);
  });

  test("the spec digest is over the effective spec: resolved per size, with the model's version, interval and ε", () => {
    const resolved = resolveSpec(easy, "s24x28", l2);
    const effective = effectiveSpecOf(resolved);
    expect(effective.difficulty).toEqual({
      model: l2.key,
      version: l2.version,
      tier: "starter",
      interval: l2.meta.tiers.starter,
      tolerance: l2.meta.tolerance,
    });
    expect(specDigestOf(resolved)).toBe(
      createHash("sha256").update(canonicalJson(effective)).digest("hex").slice(0, 16),
    );
    expect(specDigestOf(resolved)).not.toBe(specDigestOf(resolveSpec(specPreset("regular"), "s24x28", l2)));
    // Different dimensions change the effective spec and its digest.
    expect(specDigestOf(resolveSpec(easy, "s17x18", l2))).not.toBe(specDigestOf(resolved));
    // A model revision with another interval changes the digest even though the spec text is the same.
    const revised = { ...resolved, difficulty: { ...resolved.difficulty, version: 2, interval: [0.8, 0.9] as const } };
    expect(specDigestOf(revised)).not.toBe(specDigestOf(resolved));
    expect(canonicalJson({ b: 1, a: [2, { d: undefined, c: 3 }] })).toBe('{"a":[2,{"c":3}],"b":1}');
  });
});

describe("unreachable (R19)", () => {
  test("the nearest candidate is emitted with a note saying how far it is", () => {
    const input = {
      modelTitle: l2.title,
      target: 0.6,
      tolerance: 0.05,
      interval: [0.5, 0.75] as const,
      nearest: 0.8125,
    };
    expect(unreachableNote(input)).toBe(
      "全部候选都没命中：L2 普通玩家胜率目标点 0.6（区间 [0.5, 0.75]，容差 0.05），最近候选精测 0.813，偏易；照出最近候选",
    );
    expect(unreachableNote({ ...input, nearest: 0.3 })).toMatch(/最近候选精测 0\.3，偏难/);
  });
});

describe("ranking and measuring (pure)", () => {
  const spec = resolveSpec(easy, "s17x18", l2);
  const target = 0.95;
  const built = (index: number, loss: number, extra: Partial<Extract<BuildRecord, { status: "BUILT" }>> = {}) =>
    ({
      index,
      status: "BUILT",
      start: 0,
      starts: 1,
      columns: [[{ color: "a", seats: 3 }]],
      witness: [0],
      quick: { wins: 64, games: 64 },
      extra: null,
      loss,
      direction: loss === 0 ? "on" : "starter",
      reached: loss === 0,
      base_loss: loss,
      evaluations: 1,
      retractions: { unsolvable: 0, budget_exhausted: 0, constraint: 0, loss_up: 0, crossed: 0 },
      extra_tests: 0,
      hard_ends: 0,
      cache: { visits: 10, misses: 5 },
      dock_checks: { replayed: 1, solved: 0, infeasible: 0, budget: 0 },
      trace: [],
      retracted: [],
      start_details: [],
      mechanisms: null,
      solver_nodes: 0,
      violations: [],
      ...extra,
    }) as BuildRecord;
  const measured = (
    index: number,
    l2: number,
    info: { blind_steps?: number | null; dock_pressure?: number | null } = {},
  ): MeasuredRecord => ({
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
    const wide = { ...spec, difficulty: { ...spec.difficulty, interval: [0.5, 0.75] as const } };
    const point = 0.7;
    // 0.52 is inside the interval but farther than ε from the target point: a hit only by the interval rule.
    expect(Math.abs(0.52 - point)).toBeGreaterThan(wide.difficulty.tolerance);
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

  test("hit first, then precise loss, then index; violators, failures and candidates without precise readings are left out (Q10-5)", () => {
    const builds: BuildRecord[] = [
      built(0, 0),
      built(1, 0.5),
      built(2, 0.1, { violations: ["盲发 3 > blind_max 0"] }),
      { index: 3, status: "BASE_UNBUILDABLE", detail: "x", evaluations: 1 },
      built(4, 0.2),
      built(5, 0.05),
      built(6, 0.01),
    ];
    const measurements = new Map<number, Measurement>([
      [0, measured(0, 70)], // precise miss: |0.7 − 0.95| − 0.05 = 0.2 → loss 2
      [1, measured(1, 93)], // precise hit
      [4, measured(4, 80)], // precise miss: loss 1
      [6, { index: 6, status: "BUDGET_EXHAUSTED", readings: null, exact: false, deep: null }],
    ]);
    // 5 was never measured and 6 has no precise readings: neither can be picked, however small its quick loss.
    const ranked = rankCandidates(builds, measurements, target, spec);
    expect(ranked.map((r) => [r.build.index, r.hit])).toEqual([
      [1, true],
      [4, false],
      [0, false],
    ]);
    const { tolerance, scale } = spec.difficulty;
    expect(ranked[0]?.precise.loss).toBe(0);
    expect(ranked[1]?.precise.loss).toBeCloseTo((0.95 - 0.8 - tolerance) / scale, 9);
    expect(ranked[2]?.precise.loss).toBeCloseTo((0.95 - 0.7 - tolerance) / scale, 9);
    expect(missingReadings(builds, measurements).map((b) => b.index)).toEqual([6]);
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
    expect(attrs).toMatchObject({ win_rate: 0.61, win_games: 100, l1_win_rate: 0.61, decisions: 1, fatal_share: 0 });
    expect(attrs).not.toHaveProperty("l2_step_error");
    expect(attrs).not.toHaveProperty("p_greedy");
    expect(attrs).not.toHaveProperty("p_rand");
    expect(attrs).not.toHaveProperty("dock_pressure");
    expect(attrs).not.toHaveProperty("trap_depth");
    expect(attrs).not.toHaveProperty("l3_win_rate");
    const deep = readingAttributes({ ...m, deep: { l3: { wins: 20, games: 32 }, l3_full: { wins: 30, games: 32 } } });
    expect(deep).toMatchObject({ l3_win_rate: 0.625, info_gap: 0.313 });
  });

  test("precise re-check of the hard constraints (R41): dock slack only, unknown counts as broken; blind steps on the preferred line are a record", () => {
    const blindMax = spec.blindMax as number;
    const most = 5 - (spec.dockSlackMin as number);
    const builds = [built(0, 0.3), built(1, 0.2)];
    const tight = measured(1, 90, { dock_pressure: most + 1 });
    const blind = measured(0, 90, { blind_steps: blindMax + 1 });
    expect(preciseViolations(tight, spec)).toEqual([
      `车位压力 ${most + 1} > ${most}（dock_slack_min ${spec.dockSlackMin}）`,
    ]);
    expect(preciseViolations(blind, spec)).toEqual([]);
    expect(preciseViolations(measured(0, 90, { dock_pressure: null, blind_steps: null }), spec)).toEqual([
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
    ).toEqual([]);
    const measurements = new Map([[1, tight]]);
    expect(usableMeasurements(measurements, spec)).toBe(0);
    expect(topUpMeasures(builds, measurements, 1, spec)).toEqual([0]);
    // The violator is out and the unmeasured one cannot be picked yet.
    expect(rankCandidates(builds, measurements, target, spec)).toEqual([]);
  });
});

describe("orchestration", () => {
  test("one level_build child per candidate in one wave of 8; params from the seed; the level and its report", async () => {
    const run = await runMake({ spec: "starter", seed: 7, candidates: 8, config: ONE_EVALUATION }, compact);
    const builds = run.submitted.filter((c) => c.type === "pixel_bus.level_build");
    expect(keysOf(builds)).toEqual(Array.from({ length: 8 }, (_, i) => `build:${i}`));
    builds.forEach((c, i) => {
      expect(c.required).toBe(true);
      expect(c.params).toMatchObject({
        index: i,
        size: "s17x18",
        spec: easy,
        candidate_seed: STREAMS.candidate(7n, i).toString(),
      });
      const plan = quickPlan(l2.meta, "s17x18");
      expect(c.params).toMatchObject({
        target: drawTarget(resolveSpec(easy, "s17x18", l2).difficulty, 7n),
        model: { name: l2.key, version: l2.version, quick: plan.quick, extra: plan.extra },
        config: {
          // 根参数的小上限冻结后原样交给子 Job（默认值由下面 resolveMakeConfig 的用例断言）。
          stop: { evaluations: ONE_EVALUATION.stop.evaluations, patience: DEFAULT_PATIENCE },
        },
      });
    });
    const measures = run.submitted.filter((c) => c.type === "pixel_bus.level_measure");
    expect(measures.length).toBeGreaterThan(0);
    for (const m of measures) {
      expect(m.required).toBe(true);
      expect(m.params).toMatchObject({ model: { name: l2.key, version: l2.version } });
    }
    expect(run.steps).toEqual(["admit", "pick", "emit"]);
    expect(run.progress).toEqual([{ done: 8, total: 8 }]);

    expect(run.output.items).toHaveLength(1);
    const [item] = run.output.items;
    const attributes = item?.attributes ?? {};
    expect(attributeIssuesOf(levelProduct, attributes)).toEqual([]);
    expect(
      validateLevelContent(
        item?.content.bytes as Uint8Array,
        attributes,
        PALETTE.map((p) => p.hex),
      ),
    ).toEqual([]);
    expect(contentOf(run.output).format).toBe("pixel-bus-level@2");
    expect(attributes).toMatchObject({
      title: "猫 · 启蒙",
      spec_key: "starter",
      spec_digest: specDigestOf(resolveSpec(easy, "s17x18", l2)),
      difficulty_model: l2.key,
      difficulty_model_version: l2.version,
      seed: 7,
      size: "s17x18",
      colors_source: 3,
      seat_cap: 15,
      columns: 3,
      mech_total: 0,
      mechanisms: [],
      base_blind: 0,
    });
    const generation = sectionOf(run.output, "生效配置");
    const point = generation[0]?.rows.find((row: { label: string }) => row.label === "本次搜索目标点");
    const expectedPoint = drawTarget(resolveSpec(easy, "s17x18", l2).difficulty, 7n);
    expect(point?.value).toBe(`${Math.round(expectedPoint * 100)}%`);
    expect(attributes.steps).toBe(attributes.cars);
    expect(typeof attributes.win_rate).toBe("number");
    expect(typeof attributes.l1_win_rate).toBe("number");
    expect(attributes.win_games).toBeGreaterThan(0);
    expect(attributes).not.toHaveProperty("l3_win_rate");
    expect(attributes).not.toHaveProperty("info_gap");
    expect(typeof attributes.spec_hit).toBe("boolean");
    const acceptance = sectionOf(run.output, "结论");
    const comparison = acceptance[0];
    expect(comparison?.columns.map((column: { key: string }) => column.key)).toEqual([
      "metric",
      "requirement",
      "measured",
      "verdict",
    ]);
    expect(comparison?.rows.map((row: { metric: string }) => row.metric)).toEqual([
      "L2 普通玩家胜率",
      "派车步数",
      "车位余量",
      "盲发步数（沿见证）",
    ]);
    expect(comparison?.rows[0].requirement).toBe("难度区间「入门」90%–100%（含端点）");
    expect(comparison?.rows[0].measured).toContain(`/ ${attributes.win_games} 局`);
    expect(comparison?.rows[2]).toMatchObject({
      requirement: "至少 2 位",
      measured: `余 ${5 - Number(attributes.dock_pressure)} 位（最少需 ${attributes.dock_pressure} 位，共 5 位）`,
      verdict: "满足",
    });
    expect(comparison?.rows[3]).toMatchObject({
      requirement: "最多 1 步",
      measured: `${attributes.base_blind} 步`,
      verdict: "满足",
    });
    // 挑选只给图：有精测读数的候选各一根柱，本件高亮且只有一个。
    const candidates = chartsOf(run.output).find((chart) => chart.title === "候选的精测胜率");
    expect(candidates?.x.categories?.length).toBeGreaterThan(1);
    expect(candidates?.series.find((series) => series.name === "本件")?.points).toHaveLength(1);
    expect(sectionOf(run.output, "逐步明细（含撤回的步与原因）")[0]?.rows[0]).toMatchObject({ op: "基础关" });
    expect(JSON.stringify(sectionOf(run.output, "① 准入"))).toContain(
      "画作属性 fidelity 是规整时的像素口径（像素一致率）",
    );
    expect(JSON.stringify(sectionOf(run.output, "⑤ 精测"))).toContain("随机胜率");
    expect(JSON.stringify(sectionOf(run.output, "⑤ 精测"))).toMatch(/全枚举|蒙特卡洛估计/);
  });

  test("candidates = 1: a single build child, no picking among many", async () => {
    const run = await runMake({ spec: "starter", seed: 7, candidates: 1 }, cat);
    expect(keysOf(run.submitted, "pixel_bus.level_build")).toEqual(["build:0"]);
    expect(keysOf(run.submitted, "pixel_bus.level_measure")).toEqual(["measure:0"]);
    expect(run.output.items[0]?.attributes.title).toBe("猫 · 启蒙");
    // 不选用途时跟画作走。
    expect(run.output.items[0]?.attributes.usage).toBe("production");
    expect(chosenNote(run.output)).toBeUndefined();
    expect(sectionOf(run.output, "⑥ 挑选").find((block) => block.title === "选中理由与停止原因")?.entries).toContain(
      "只有 1 个候选，不挑选",
    );
  });

  test("a level cannot take a usage its artwork does not allow, before any child is submitted", async () => {
    for (const [artwork, usage] of [
      ["benchmark", "production"],
      ["benchmark", "experiment"],
      ["experiment", "production"],
      ["production", "benchmark"],
    ] as const) {
      const art = { ...compact, attributes: { ...compact.attributes, usage: artwork } };
      let submitted: readonly unknown[] = [];
      await expect(
        runMake({ spec: "starter", seed: 7, candidates: 1, usage }, art, {
          onSubmitted: (calls) => (submitted = calls),
        }),
      ).rejects.toMatchObject({ code: "PIXEL_BUS_USAGE_NOT_ALLOWED" });
      expect(submitted).toEqual([]);
    }
    for (const invalid of [undefined, "toString", "invalid"])
      expect(levelUsage(invalid, undefined)).toHaveProperty("problem");
    expect(levelUsage("production", "experiment")).toEqual({ usage: "experiment" });
    expect(levelUsage("experiment", undefined)).toEqual({ usage: "experiment" });
  });

  test("a level follows its artwork's usage, and remeasuring keeps it", async () => {
    const rival = { ...compact, attributes: { ...compact.attributes, usage: "benchmark" } };
    const run = await runMake({ spec: "starter", seed: 7, candidates: 1 }, rival);
    const made = run.output.items[0];
    if (made === undefined) throw new Error("no level");
    expect(made.attributes.usage).toBe("benchmark");
    const again = await runProduction(
      pixelBusGame,
      "pixel_bus.level_remeasure",
      { measured_from: "made", artwork: compact.item_id },
      {
        inputs: {
          artwork: [compact],
          measured_from: [
            {
              item_id: "made",
              product: "level",
              attributes: made.attributes,
              content: made.content.bytes,
              media_type: made.content.media_type,
              sources: [{ role: "artwork", item_id: compact.item_id }],
            },
          ],
        },
      },
    );
    expect(again.output.items[0]?.attributes.usage).toBe("benchmark");
  });

  test("mechanisms survive the child results: the measured and emitted level keeps them (P2)", async () => {
    // 回归：`level_build` 结果的线上形态曾只留颜色与座位，双车丢失后精测重放不赢，冰冻、神秘、隧道丢失后照样落件。
    // 冰冻教学要单车颜色，猫的车队没有（见 mechanism-generation 测试）；冰冻与其他机制走同一线上形态。
    for (const spec of ["teach-pair", "teach-mystery", "teach-tunnel"] as const) {
      const run = await runMake({ spec, seed: 7, candidates: 1 }, cat);
      const kind = spec.slice("teach-".length) as "pair" | "mystery" | "tunnel";
      const measure = run.submitted.find((c) => c.type === "pixel_bus.level_measure");
      if (measure === undefined) throw new Error(`${spec}: no measure child`);
      const cars = (measure.params.columns as Record<string, unknown>[][]).flat();
      expect(cars.filter((car) => kind in car).length, spec).toBe(kind === "pair" ? 2 : 1);
      const content = contentOf(run.output) as { columns: Record<string, unknown>[][] };
      expect(content.columns.flat().filter((car) => kind in car).length, spec).toBe(kind === "pair" ? 2 : 1);
      expect(run.output.items[0]?.attributes[`mech_${kind}`], spec).toBe(1);
      expect(run.output.items[0]?.attributes.teach_ok, spec).toBe(true);
    }
  });

  test("waves of 8: ten candidates that never hit run as 8 + 2, then stop as used up", async () => {
    const run = await runMake({ spec: json(never), seed: 7, candidates: 10, config: ONE_EVALUATION }, compact, {
      smallStop: false,
    });
    expect(keysOf(run.submitted, "pixel_bus.level_build")).toEqual(Array.from({ length: 10 }, (_, i) => `build:${i}`));
    expect(WAVE_SIZE).toBe(8);
    expect(run.progress).toEqual([
      { done: 8, total: 10 },
      { done: 10, total: 10 },
    ]);
    // The first build of the second wave comes after the first wave's measure.
    const order = keysOf(run.submitted);
    expect(order.indexOf("build:8")).toBeGreaterThan(order.findIndex((k) => k.startsWith("measure:")));
    expect(run.output.items[0]?.attributes.spec_hit).toBe(false);
    expect(sectionOf(run.output, "⑥ 挑选").find((block) => block.title === "选中理由与停止原因")?.entries[1]).toMatch(
      /^候选用完（构造了 10 个），补测 \d+ 个$/,
    );
  });

  test("count 3 of 4 candidates gives three different measured levels, best first", async () => {
    const run = await runMake({ spec: "starter", seed: 7, candidates: 4, count: 3 }, cat);
    expect(run.output.items).toHaveLength(3);
    expect(new Set(run.output.items.map((i) => Buffer.from(i.content.bytes).toString())).size).toBe(3);
    const losses = run.output.items.map((_, index) => noteLoss(chosenNote(run.output, index)));
    for (const loss of losses) expect(Number.isFinite(loss)).toBe(true);
    expect([...losses].sort((a, b) => a - b)).toEqual(losses);
    for (const item of run.output.items) expect(item.attributes.readings_exact).toBe(true);
    expect(sectionOf(run.output, "底稿参数", 1)[0]?.rows[0]?.value).toMatch(/（排序名次 2）$/);
  });

  // 同参数同种子逐字节相同由 job-contract.test.ts 的接入测试断言；这里只测没写种子时用 Job 自己的种子。
  test("without a seed the Job's own seed is used", async () => {
    const own = await runMake({ spec: "starter", candidates: 1 }, cat, { seed: 1234 });
    expect(own.output.items[0]?.attributes.seed).toBe(1234);
    expect(own.submitted[0]?.params.candidate_seed).toBe(STREAMS.candidate(1234n, 0).toString());
  });

  test("an inline spec reaches admission; an invalid mechanism density fails before any child", async () => {
    const spec = JSON.parse(JSON.stringify({ ...withColors(easy, [2, 2]), key: "mine" }));
    const inline = await runMake({ spec, seed: 7, candidates: 1 }, cat);
    expect(inline.output.items[0]?.attributes).toMatchObject({
      title: "猫 · 自定义",
      spec_key: "custom",
      colors: 2,
    });
    let submitted: readonly ChildCall[] = [];
    const unsupported = { ...spec, structure: { ...spec.structure, mechanisms: { density: [0.6, 0.7] } } };
    const failure = await failureOf(
      runMake({ spec: unsupported, seed: 7 }, cat, { onSubmitted: (s) => (submitted = s) }),
    );
    expect([failure.code, failure.detail]).toEqual([
      "PIXEL_BUS_SPEC_INVALID",
      "structure.mechanisms.density：structure.mechanisms.density 应满足 0 ≤ 下限 ≤ 上限 ≤ 0.5，实际是 [0.6, 0.7]",
    ]);
    expect(submitted).toEqual([]);
  });

  test("nearest when no candidate hits: all candidates run, the level is marked unreachable and missed", async () => {
    const run = await runMake({ spec: json(never), seed: 7, candidates: 3, config: ONE_EVALUATION }, cat, {
      smallStop: false,
    });
    expect(keysOf(run.submitted, "pixel_bus.level_build")).toEqual(["build:0", "build:1", "build:2"]);
    expect(run.output.items[0]?.attributes).toMatchObject({ spec_hit: false });
    const target = sectionOf(run.output, "⑥ 挑选");
    expect(target.find((block) => block.title === "不可达")?.entries[0]).toMatch(
      /^全部候选都没命中：L2 普通玩家胜率目标点 0\.\d+（区间 \[0\.8, 0\.95\]，容差 0\.05），最近候选精测 [\d.]+，偏易；照出最近候选$/,
    );
  });
});

describe("mechanism overlay (R51)", () => {
  // 24×28 场景夹具保留真实的依赖关系与机制摆放约束。
  const big = artworkInput("s24x28", "城");
  const regular = specPreset("regular");
  const rowOf = (output: Parameters<typeof reportOf>[0], label: string) =>
    sectionOf(output, "生效配置")
      .flatMap((block) => block.rows ?? [])
      .find((row: { label: string }) => row.label === label);

  test("small artwork preserves explicit overlays in admission and production", async () => {
    const plain = admitLevel(cat.content, easy, 7n);
    if (!plain.ok) throw new Error(plain.detail);
    for (const mechanisms of ["light", "medium", "heavy"] as const) {
      const admitted = admitLevel(cat.content, easy, 7n, mechanisms);
      if (!admitted.ok) throw new Error(admitted.detail);
      expect(admitted.admission).toMatchObject({ mechLevel: mechanisms, overlay: mechanisms });
      expect(admitted.admission.resolved.mechanisms).toMatchObject({ density: MECHANISM_DENSITY[mechanisms] });
      expect(admitted.admission.specDigest).not.toBe(plain.admission.specDigest);
    }
    const run = await runMake({ spec: "starter", mechanisms: "light", seed: 7, candidates: 1 }, cat);
    expect(run.output.items[0]?.attributes).toMatchObject({ mech_level: "light", teach_ok: false });
    expect(run.output.items[0]?.attributes.mech_total).toBeGreaterThan(0);
  });

  test("an overlay is written into the top level before by_size: 24×28 takes it, the title and mech_level say so", async () => {
    const admitted = admitLevel(big.content, regular, 7n, "heavy");
    if (!admitted.ok) throw new Error(admitted.detail);
    expect(admitted.admission).toMatchObject({ mechLevel: "heavy" });
    const cars = admitted.admission.fleet.length;
    const run = await runMake(
      { spec: "regular", mechanisms: "heavy", seed: 7, candidates: 1, config: ONE_EVALUATION },
      big,
    );
    const [item] = run.output.items;
    const attributes = item?.attributes ?? {};
    expect(attributes).toMatchObject({ mech_level: "heavy", spec_key: "regular", size: "s24x28", teach_ok: false });
    expect(attributes.title).toBe("城 · 常规 · 重机制");
    expect(attributeIssuesOf(levelProduct, attributes)).toEqual([]);
    expect(
      validateLevelContent(
        item?.content.bytes as Uint8Array,
        attributes,
        PALETTE.map((p) => p.hex),
      ),
    ).toEqual([]);
    // The placed mechanism cars never exceed the top of the density range (a pair is two cars).
    const mechCount = Number(attributes.mech_total);
    expect(mechCount).toBeGreaterThan(0);
    expect(mechCount).toBeLessThanOrEqual(Math.round(MECHANISM_DENSITY.heavy[1] * cars));
    expect(rowOf(run.output, "机制密度")?.value).toBe("重机制");
    // The spec digest is over the effective spec: it differs from the plain one, the key stays.
    expect(attributes.spec_digest).not.toBe(specDigestOf(resolveSpec(regular, "s24x28", l2)));
  });

  // 重机制由上面的完整画作覆盖。轻、中机制保留场景内部的色块相邻关系，让双车有合法位置。
  const scene = presetGrid("s24x28");
  const smallScene = artworkInput("s24x28", "城", {
    ...scene,
    rows: scene.rows.map((line, i) => (i >= 3 && i < 21 ? `....${line.slice(4, 20)}....` : ".".repeat(scene.width))),
  });
  test.each([
    ["light", "轻机制"],
    ["medium", "中机制"],
  ] as const)(
    "overlay %s names itself in the title and mech_level; the placed mechanisms stay within its range",
    async (mechanisms, suffix) => {
      const admitted = admitLevel(smallScene.content, regular, 7n, mechanisms);
      if (!admitted.ok) throw new Error(admitted.detail);
      const run = await runMake(
        { spec: "regular", mechanisms, seed: 7, candidates: 1, config: ONE_EVALUATION },
        smallScene,
      );
      const attributes = run.output.items[0]?.attributes ?? {};
      expect(attributes.title).toBe(`城 · 常规 · ${suffix}`);
      expect(attributes.mech_level).toBe(mechanisms);
      expect(Number(attributes.mech_total)).toBeLessThanOrEqual(
        Math.round(MECHANISM_DENSITY[mechanisms][1] * admitted.admission.fleet.length),
      );
    },
  );

  test("an overlay on a spec that already asks for mechanisms fails as SPEC_INVALID before any child (top level, by_size)", async () => {
    let submitted: readonly ChildCall[] = [];
    const failure = await failureOf(
      runMake({ spec: "teach-pair", mechanisms: "heavy", seed: 7 }, cat, { onSubmitted: (s) => (submitted = s) }),
    );
    expect([failure.code, failure.detail]).toEqual([
      "PIXEL_BUS_SPEC_INVALID",
      "structure.mechanisms：规格 teach-pair 已自带机制要求，不能再叠加重机制",
    ]);
    expect(submitted).toEqual([]);
    expect(admitLevel(cat.content, specPreset("teach-pair"), 7n, "medium")).toMatchObject({
      ok: false,
      code: "PIXEL_BUS_SPEC_INVALID",
      detail: "structure.mechanisms：规格 teach-pair 已自带机制要求，不能再叠加中机制",
    });
    const inSize: SpecInput = { ...regular, by_size: { s24x28: { structure: { mechanisms: { teach: "pair" } } } } };
    expect(admitLevel(big.content, inSize, 7n, "light")).toEqual({
      ok: false,
      code: "PIXEL_BUS_SPEC_INVALID",
      detail: "by_size.s24x28.structure.mechanisms：规格 regular 已自带机制要求，不能再叠加轻机制",
    });
    // Without an overlay the same spec is fine.
    expect(admitLevel(big.content, inSize, 7n)).toMatchObject({ ok: true, admission: { mechLevel: "teach" } });
  });

  test("a level with a single mechanism is not a teaching level unless the spec is a teaching spec (teach_ok)", async () => {
    // 夹具 17×18 画作小，用不带 by_size 的常规规格，机制才不被该尺寸的覆盖去掉（by_size 的行为见上面的用例）。
    const flat: SpecInput = { ...regular, by_size: {} };
    // One slot, tunnel only: the structural teaching shape holds, but an inline density spec is no teaching spec.
    const probe = admitLevel(cat.content, flat, 7n);
    if (!probe.ok) throw new Error(probe.detail);
    const slot = 1 / probe.admission.fleet.length;
    const spec = {
      ...json(flat),
      key: "one-tunnel",
      structure: {
        ...json(flat).structure,
        mechanisms: { density: [slot, slot], weights: { freeze: 0, pair: 0, mystery: 0, tunnel: 1 } },
      },
    };
    const run = await runMake({ spec, seed: 7, candidates: 1, config: ONE_EVALUATION }, cat);
    const [item] = run.output.items;
    const attributes = item?.attributes ?? {};
    expect(attributes).toMatchObject({
      mech_level: "custom",
      mech_total: 1,
      mech_kinds: 1,
      mech_tunnel: 1,
      teach_ok: false,
    });
    const palette = PALETTE.map((p) => p.hex);
    expect(validateLevelContent(item?.content.bytes as Uint8Array, attributes, palette)).toEqual([]);
    // Claiming the teaching shape for it is refused; the same level under a teaching spec would be teach_ok.
    expect(validateLevelContent(item?.content.bytes as Uint8Array, { ...attributes, teach_ok: true }, palette)).toEqual(
      ["属性 teach_ok 为 true，应为 false（教学构成满足且机制密度为 teach 才为 true）"],
    );
    expect(
      validateLevelContent(
        item?.content.bytes as Uint8Array,
        { ...attributes, mech_level: "teach", teach_ok: true },
        palette,
      ),
    ).toEqual([]);
  });
});

describe("make config (B2-0010 §4)", () => {
  const params = { artwork: "01J0RWF4G5QYEXXRMC859B9J83", spec: "starter" };

  test("parameter groups are bounded; extra fields refused", () => {
    expect(levelMake.params.parse({ ...params, config: {} })).toMatchObject({ config: {} });
    expect(levelMake.params.parse({ ...params, config: { stop: { patience: 3 } } })).toMatchObject({
      config: { stop: { patience: 3 } },
    });
    for (const config of [
      { layout: { name: "peel_round_robin" } },
      { search: { name: "priority" } },
      { unreachable: { name: "nearest" } },
      { stop: { evaluations: 601 } },
      { stop: { patience: 0 } },
      { games: { quick: 257 } },
      { games: { extra: 1 } },
      { games: { precise: 512 } },
      { player: { depth: 1 } },
    ])
      expect(levelMake.params.safeParse({ ...params, config }).success, JSON.stringify(config)).toBe(false);
  });

  test("the effective config is frozen at admission: defaults from the model, overrides marked as given", () => {
    const spec = resolveSpec(specPreset("regular"), "s38x52", l2);
    const plan = quickPlan(l2.meta, "s38x52");
    const defaults = resolveMakeConfig(spec, undefined);
    expect(defaults).toMatchObject({
      skeleton: { version: SKELETON_VERSION, mix: OP_MIX },
      difficulty_model: {
        name: l2.key,
        version: l2.version,
        tier: "regular",
        interval: l2.meta.tiers.regular,
        tolerance: l2.meta.tolerance,
        scale: l2.meta.scale,
        games: { quick: plan.quick, extra: plan.extra, precise: l2.meta.games.precise, sequential: plan.sequential },
      },
      constraints: { blind_max: spec.blindMax, dock_slack_min: spec.dockSlackMin, mechanisms: null },
      stop: { evaluations: plan.evaluations, patience: DEFAULT_PATIENCE },
      given: [],
    });
    const custom = resolveMakeConfig(spec, {
      stop: { evaluations: 7 },
      games: { quick: 12 },
    });
    expect(custom).toMatchObject({
      stop: { evaluations: 7, patience: DEFAULT_PATIENCE },
      difficulty_model: { games: { quick: 12, extra: plan.extra, sequential: plan.sequential } },
      given: ["stop.evaluations", "games.quick"],
    });
  });

  test("the config reaches the build children and the report says what was given", async () => {
    const config = { games: { quick: 12, extra: 16 } };
    const run = await runMake({ spec: "starter", seed: 7, candidates: 1, config }, cat);
    expect(run.submitted[0]?.params).toMatchObject({
      model: { name: l2.key, quick: 12, extra: 16 },
    });
    const rows = sectionOf(run.output, "生效配置")[0]?.rows;
    expect(rows).toContainEqual({ category: "配置参数", label: "快测局数", value: "12 局（本次指定）" });
    expect(rows).toContainEqual({
      category: "配置参数",
      label: "换起点耐心（无显著改进的次数）",
      value: `${DEFAULT_PATIENCE}（默认）`,
    });
  });
});

describe("hits come only from measurements", () => {
  test("a measured proof of required dock slack admits the level without fabricating its minimum", async () => {
    const children = rewriting((child, result) =>
      child.type === "pixel_bus.level_measure"
        ? {
            ...result,
            exact: false,
            readings: { ...(result.readings as object), dock_pressure: null, l2: { wins: 500, games: 512 } },
            dock_proof: { docks: child.params.dock_limit, status: "FEASIBLE", nodes: 0, replayed: true },
          }
        : result,
    );
    const run = await runMake({ spec: "starter", seed: 7, candidates: 1 }, compact, { overrides: children });
    expect(run.submitted.find((c) => c.type === "pixel_bus.level_measure")?.params.dock_limit).toBe(3);
    const attributes = run.output.items[0]?.attributes;
    expect(attributes).toMatchObject({ spec_hit: true, win_games: 512, readings_exact: false });
    expect(attributes).not.toHaveProperty("dock_pressure");
    const rows = sectionOf(run.output, "结论")[0]?.rows;
    expect(rows).toContainEqual(
      expect.objectContaining({
        metric: "车位余量",
        measured: "已证明至少余 2 位，最少所需车位数未知",
        verdict: "满足",
      }),
    );
  });

  test("report facts use two-column tables and keep root and candidate seeds as original text", async () => {
    const seed = 1234567;
    const run = await runMake({ spec: "starter", seed, candidates: 1 }, compact);
    const flatten = (blocks: readonly ReportBlock[]): readonly ReportBlock[] =>
      blocks.flatMap((block) => (block.kind === "SECTION" ? [block, ...flatten(block.blocks)] : [block]));
    expect(flatten(reportOf(run.output).blocks).some((block) => block.kind === "METRIC")).toBe(false);
    const admission = sectionOf(run.output, "全部准入参数与画作特征");
    expect(admission[0]?.rows.find((row: { label: string }) => row.label === "根种子")).toEqual({
      label: "根种子",
      value: String(seed),
    });
    const base = sectionOf(run.output, "底稿参数");
    expect(base[0]?.rows.find((row: { label: string }) => row.label === "候选子流种子")).toEqual({
      label: "候选子流种子",
      value: STREAMS.candidate(BigInt(seed), 0).toString(),
    });
    for (const table of [admission[0], base[0]]) {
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
    const generation = sectionOf(run.output, "生效配置");
    expect(generation).toHaveLength(1);
    expect(generation[0]).toMatchObject({
      kind: "TABLE",
      title: "生效配置",
      columns: [
        { key: "category", label: "类别", format: "TAG", tags: ["组件", "配置参数", "任务参数", "内部超参数"] },
        { key: "label", label: "项目" },
        { key: "value", label: "值" },
      ],
    });
    expect(generation[0]?.rows).toContainEqual({
      category: "内部超参数",
      label: "精测局数（难度模型）",
      value: l2.meta.games.precise,
    });
    expect(generation[0]?.rows).toContainEqual({ category: "任务参数", label: "候选上限", value: 1 });
  });

  test("the report is the conclusion followed by the production chain; detail sections are collapsed", async () => {
    const run = await runMake({ spec: "starter", seed: 7, candidates: 1 }, compact);
    const blocks = reportOf(run.output).blocks;
    expect(blocks.map((block) => [block.kind, block.title])).toEqual([
      ["SECTION", "结论"],
      ["SECTION", "① 准入"],
      ["SECTION", "② 底稿"],
      ["SECTION", "③ 摆机制"],
      ["SECTION", "④ 加难"],
      ["SECTION", "⑤ 精测"],
      ["SECTION", "⑥ 挑选"],
      ["SECTION", "⑦ 出件"],
    ]);
    for (const section of blocks.slice(1)) expect(section.blocks[0]).toMatchObject({ kind: "LIST" });
    const collapsed = (section: string, title: string) =>
      sectionOf(run.output, section).find((block) => block.title === title);
    expect(collapsed("④ 加难", "逐步明细（含撤回的步与原因）")).toMatchObject({ collapsed: true });
    expect(collapsed("⑦ 出件", "生效配置")).toMatchObject({ collapsed: true });
    expect(JSON.stringify(blocks)).not.toMatch(/耗时|毫秒/);
  });

  test("every chart passes the SDK report schema; the steps that a chart explains carry the chart", async () => {
    const run = await runMake({ spec: "starter", seed: 7, candidates: 3 }, compact);
    expect(ReportDocumentSchema.safeParse(reportOf(run.output)).success).toBe(true);
    expect(reportProblems(run.output.items[0]?.report?.bytes ?? new Uint8Array())).toEqual([]);
    const charts = chartsOf(run.output);
    expect(charts.map((chart) => chart.title)).toEqual(
      expect.arrayContaining(["加难过程的快测胜率", "不同水平玩家的胜率", "候选的精测胜率", "对局数（全部候选合计）"]),
    );
    for (const chart of charts) {
      expect(chart.summary.length).toBeGreaterThan(0);
      expect(ReportBlockSchema.safeParse(chart).success, chart.title).toBe(true);
    }
    const climb = charts.find((chart) => chart.title === "加难过程的快测胜率");
    const ladder = charts.find((chart) => chart.title === "不同水平玩家的胜率");
    expect(climb?.series[0]).toMatchObject({ name: "接受的步（快测）", mark: "LINE" });
    expect(climb?.x.scale).toBe("NUMBER");
    expect(ladder?.x.categories).toEqual(expect.arrayContaining(["随机", "L1（前瞻 1 步）", "L2（命中依据）"]));
    // 精测胜率只在结论里写一次：⑤ 的标题结果与 ⑥ 的停止原因之外，步骤标题不再重复它。
    const outline = reportOf(run.output).blocks.map((block: { summary?: string }) => block.summary ?? "");
    expect(outline.filter((summary: string) => /精测胜率/.test(summary))).toEqual([]);
  });

  test("the report bytes are identical for the same input", async () => {
    const [first, second] = await Promise.all(
      [0, 1].map(() => runMake({ spec: "starter", seed: 7, candidates: 2 }, compact)),
    );
    expect(
      Buffer.from(first?.output.items[0]?.report?.bytes ?? []).equals(
        Buffer.from(second?.output.items[0]?.report?.bytes ?? []),
      ),
    ).toBe(true);
    expect(first?.output.items[0]?.report?.bytes.length).toBeGreaterThan(0);
  });

  test("steps that did not happen say why: no mechanisms, a single candidate", async () => {
    const run = await runMake({ spec: "starter", seed: 7, candidates: 1 }, compact);
    expect(JSON.stringify(sectionOf(run.output, "③ 摆机制"))).toContain("本规格不放机制");
    expect(chartsOf(run.output).map((chart) => chart.title)).not.toContain("机制在开局车队里的位置");
    expect(JSON.stringify(sectionOf(run.output, "⑥ 挑选"))).toContain("只有 1 个候选，不挑选");
  });

  test("a mechanism spec gets the placement chart: both cars of a pair by column and depth", async () => {
    const run = await runMake({ spec: "teach-pair", seed: 7, candidates: 1 }, cat);
    const chart = chartsOf(run.output).find((block) => block.title === "机制在开局车队里的位置");
    expect(chart?.series.map((series: { name: string }) => series.name)).toEqual(["双车"]);
    expect(chart?.series[0]?.points).toHaveLength(2);
    expect(chart?.x.categories?.[0]).toBe("第 1 列");
    expect(ReportDocumentSchema.safeParse(reportOf(run.output)).success).toBe(true);
  });

  test.each([256, 384])("an interval endpoint of %i wins is accepted even with positive search loss", async (wins) => {
    // Seed 7 draws the target point 0.56: both interval endpoints are farther than ε from it.
    const regular: SpecInput = { ...specPreset("regular"), by_size: {} };
    const endpoint = rewriting((child, result) =>
      child.type === "pixel_bus.level_measure"
        ? { ...result, readings: { ...(result.readings as object), l2: { wins, games: 512 } } }
        : result,
    );
    const run = await runMake({ spec: json(regular), seed: 7, candidates: 1 }, compact, { overrides: endpoint });
    expect(run.output.items[0]?.attributes).toMatchObject({ spec_hit: true, win_rate: wins / 512 });
    const acceptance = sectionOf(run.output, "结论");
    expect(acceptance[0]?.title).toBe("规格「自定义」 · 无机制 · 命中");
    expect(acceptance[0]?.rows[0]).toMatchObject({
      metric: "L2 普通玩家胜率",
      verdict: "命中区间",
    });
    expect(JSON.stringify(acceptance)).not.toContain("偏易");
    expect(JSON.stringify(acceptance)).not.toContain("偏难");
    // 搜索损失为正：选中理由写的是偏离目标点的方向，不是「到达目标点容差」。
    expect(sectionOf(run.output, "⑥ 挑选").find((block) => block.title === "选中理由与停止原因")?.entries[0]).toMatch(
      /[高低]于目标点$/,
    );
  });

  test.each([
    [4999, "偏难"],
    [7501, "偏易"],
  ] as const)("acceptance and the stored rate retain the exact %i / 10000 value", async (wins, direction) => {
    const regular: SpecInput = { ...specPreset("regular"), by_size: {} };
    const outside = rewriting((child, result) =>
      child.type === "pixel_bus.level_measure"
        ? { ...result, readings: { ...(result.readings as object), l2: { wins, games: 10000 } } }
        : result,
    );
    const run = await runMake({ spec: json(regular), seed: 7, candidates: 1 }, compact, { overrides: outside });
    expect(run.output.items[0]?.attributes).toMatchObject({
      spec_hit: false,
      win_rate: wins / 10000,
      win_wins: wins,
    });
    const acceptance = sectionOf(run.output, "结论");
    expect(acceptance[0]?.title).toBe(`规格「自定义」 · 无机制 · 未命中 · ${direction}`);
    const l2 = acceptance[0]?.rows[0];
    expect(l2.verdict).toBe(direction);
    expect(l2.measured).toContain(`${wins} / 10000`);
    expect(l2.measured).toContain(`${wins / 100}%`);
  });

  test("partial production: fewer pickable candidates than requested emits what there is", async () => {
    const unknown = rewriting((child, result) =>
      child.callKey === "build:1"
        ? { index: 1, status: "READINGS_UNKNOWN", detail: "车位余量未知", evaluations: 1 }
        : result,
    );
    const run = await runMake({ spec: "starter", seed: 7, candidates: 2, count: 2 }, compact, { overrides: unknown });
    expect(run.output.items).toHaveLength(1);
    expect(sectionOf(run.output, "候选计数与搜索过程")[0]?.rows).toEqual(
      expect.arrayContaining([
        { label: "候选上限", value: 2 },
        { label: "已尝试候选数（含构造失败）", value: 2 },
        { label: "目标产出数", value: 2 },
        { label: "最终选中数", value: 1 },
      ]),
    );
  });

  test("a candidate without precise readings is never picked (Q10-5); if none is left the root fails naming why", async () => {
    const unread = rewriting((child, result) =>
      child.type === "pixel_bus.level_measure"
        ? { ...result, status: "BUDGET_EXHAUSTED", readings: null, exact: false }
        : result,
    );
    const failure = await failureOf(
      runMake({ spec: "starter", seed: 7, candidates: 2 }, compact, { overrides: unread }),
    );
    expect([failure.code, failure.detail]).toEqual([
      "PIXEL_BUS_READINGS_UNKNOWN",
      "2 个构造成功的候选精测都没有读数\n候选 0：精测求解预算用完，没有读数（不可挑，Q10-5）\n候选 1：精测求解预算用完，没有读数（不可挑，Q10-5）",
    ]);
    // Mixed with a constraint violator it is CONSTRAINT_UNMET, and each candidate says why.
    const mixed = rewriting((child, result) =>
      child.type === "pixel_bus.level_build" && result.index === 1
        ? { ...result, violations: ["盲发 3 > blind_max 0"] }
        : child.type === "pixel_bus.level_measure"
          ? { ...result, status: "UNSOLVABLE", readings: null, exact: false }
          : result,
    );
    const other = await failureOf(runMake({ spec: "starter", seed: 7, candidates: 2 }, compact, { overrides: mixed }));
    expect([other.code, other.detail]).toEqual([
      "PIXEL_BUS_CONSTRAINT_UNMET",
      "2 个构造成功的候选都不可挑（违反硬约束或精测没有读数）\n候选 0：精测未找到获胜解，没有读数（不可挑，Q10-5）\n候选 1：盲发 3 > blind_max 0",
    ]);
  });

  test("disabled hard constraints say so in the acceptance table", async () => {
    const unconstrained: SpecInput = {
      ...easy,
      structure: { ...easy.structure, blind_max: null, dock_slack_min: null },
      by_size: {},
    };
    const run = await runMake({ spec: json(unconstrained), seed: 7, candidates: 1 }, compact);
    const rows = sectionOf(run.output, "结论")[0]?.rows;
    expect(rows.slice(1).map((row: { verdict: string }) => row.verdict)).toEqual(["不约束", "不约束", "不约束"]);
  });

  test("a quick hit measured off the target is not a hit; the conclusion says the L2 win rate and which way", async () => {
    const off = rewriting((child, result) =>
      child.type === "pixel_bus.level_measure"
        ? { ...result, readings: { ...(result.readings as object), l2: { wins: 0, games: 512 } } }
        : child.type === "pixel_bus.level_build" && result.status === "BUILT"
          ? { ...result, loss: 0, direction: "on", reached: true }
          : result,
    );
    const run = await runMake({ spec: "starter", seed: 7, candidates: 2 }, compact, { overrides: off });
    // Every reached candidate of the wave was measured; none hit, so no top-up is needed (count 1).
    expect(keysOf(run.submitted, "pixel_bus.level_measure")).toEqual(["measure:0", "measure:1"]);
    expect(run.output.items[0]?.attributes).toMatchObject({
      spec_hit: false,
      win_rate: 0,
    });
    const acceptance = sectionOf(run.output, "结论");
    expect(acceptance[0]?.title).toBe("规格「启蒙」 · 无机制 · 未命中 · 偏难");
    const l2 = acceptance[0]?.rows[0];
    expect(l2).toMatchObject({ metric: "L2 普通玩家胜率", verdict: "偏难" });
    expect(l2.measured).toContain("0%");
    expect(l2.measured).toContain("512");
  });

  test("a measurement on the target is a hit: the run stops at the wave boundary with HITS", async () => {
    let target = 0;
    const onTarget = rewriting((child, result) => {
      if (child.type === "pixel_bus.level_build") target = child.params.target as number;
      if (child.type !== "pixel_bus.level_measure") return result;
      return {
        ...result,
        readings: { ...(result.readings as object), l2: { wins: Math.round(target * 400), games: 400 } },
      };
    });
    const run = await runMake({ spec: "starter", seed: 7, candidates: 16, config: ONE_EVALUATION }, compact, {
      overrides: onTarget,
    });
    expect(keysOf(run.submitted, "pixel_bus.level_build")).toHaveLength(8);
    expect(run.output.items[0]?.attributes).toMatchObject({
      spec_hit: true,
      win_rate: target,
      win_games: 400,
    });
    expect(run.output.items[0]?.attributes).not.toHaveProperty("unreachable_policy");
    const acceptance = sectionOf(run.output, "结论")[0];
    expect(acceptance?.title).toBe("规格「启蒙」 · 无机制 · 命中");
    expect(acceptance?.rows[0].measured).toContain("/ 400 局");
    expect(sectionOf(run.output, "候选计数与搜索过程")[0]?.rows).toEqual(
      expect.arrayContaining([
        { label: "候选上限", value: 16 },
        { label: "已尝试候选数（含构造失败）", value: 8 },
        { label: "命中候选数", value: keysOf(run.submitted, "pixel_bus.level_measure").length },
        { label: "未精测或缺少读数", value: 8 - keysOf(run.submitted, "pixel_bus.level_measure").length },
        { label: "可用候选命中率", value: expect.stringContaining("100.0%") },
        {
          label: "通过解法回放并返回精测结果",
          value: keysOf(run.submitted, "pixel_bus.level_measure").length,
        },
      ]),
    );
    expect(sectionOf(run.output, "生效配置")[0]?.rows).toContainEqual({
      category: "内部超参数",
      label: "精测局数（难度模型）",
      value: l2.meta.games.precise,
    });
    const diagnostics = sectionOf(run.output, "⑥ 挑选");
    expect(chosenNote(run.output)).toMatch(/^快测 [\d.]+%\n精测损失 [\d.]+，名次 1，命中/);
    expect(diagnostics.find((block) => block.title === "选中理由与停止原因")?.entries[1]).toMatch(
      /^精测命中 \d+ 个，达到产出数（构造了 8 个候选）$/,
    );
  });
});

describe("failures", () => {
  test("a precise hard constraint violation still refuses the candidate before making a product report", async () => {
    const violating = rewriting((child, result) =>
      child.type === "pixel_bus.level_measure"
        ? { ...result, readings: { ...(result.readings as object), dock_pressure: 4 } }
        : result,
    );
    const failure = await failureOf(
      runMake({ spec: "starter", seed: 7, candidates: 1 }, compact, { overrides: violating }),
    );
    expect(failure.code).toBe("PIXEL_BUS_CONSTRAINT_UNMET");
    expect(failure.detail).toContain("车位压力 4 > 3（dock_slack_min 2）");
  });

  test("a failed build child fails the root with JOB_CHILD_FAILED naming its call key", async () => {
    const failing = (call: ChildCall) => (call.callKey === "build:3" ? { fail: "JOB_TIMEOUT" } : undefined);
    const failure = await failureOf(
      runMake({ spec: "starter", seed: 7, candidates: 8 }, compact, { overrides: failing }),
    );
    // 与引擎一致：必需子 Job 失败，错误详情只写调用键（失败码在子 Job 自己的记录里）。
    expect([failure.code, failure.detail]).toEqual(["JOB_CHILD_FAILED", "build:3"]);
  });

  test("every candidate unbuildable: PIXEL_BUS_BASE_UNBUILDABLE with each candidate's reason", async () => {
    const unbuildable = rewriting((child, result) =>
      child.type === "pixel_bus.level_build"
        ? { index: result.index, status: "BASE_UNBUILDABLE", detail: "第 3 步等待 6 辆", evaluations: 1 }
        : result,
    );
    const failure = await failureOf(
      runMake({ spec: "starter", seed: 7, candidates: 2 }, compact, { overrides: unbuildable }),
    );
    expect([failure.code, failure.detail]).toEqual([
      "PIXEL_BUS_BASE_UNBUILDABLE",
      "2 个候选都构造失败\n候选 0：第 3 步等待 6 辆\n候选 1：第 3 步等待 6 辆",
    ]);
  });

  test("every candidate's base readings unknown: PIXEL_BUS_READINGS_UNKNOWN naming the reading and budget", async () => {
    const reason = "第 0 个起点的基础关快测读数说不清：车位余量：D* = 3 的求解用完 20000 节点预算仍未判出可解与否";
    const unknown = rewriting((child, result) =>
      child.type === "pixel_bus.level_build"
        ? { index: result.index, status: "READINGS_UNKNOWN", detail: reason, evaluations: 1 }
        : result,
    );
    const failure = await failureOf(
      runMake({ spec: "starter", seed: 7, candidates: 2 }, compact, { overrides: unknown }),
    );
    expect([failure.code, failure.detail]).toEqual([
      "PIXEL_BUS_READINGS_UNKNOWN",
      `2 个候选的基础关快测读数都说不清\n候选 0：${reason}\n候选 1：${reason}`,
    ]);
    // Mixed with an unbuildable candidate it stays BASE_UNBUILDABLE.
    const mixed = rewriting((child, result) =>
      child.type === "pixel_bus.level_build"
        ? result.index === 0
          ? { index: 0, status: "READINGS_UNKNOWN", detail: reason, evaluations: 1 }
          : { index: result.index, status: "BASE_UNBUILDABLE", detail: "x", evaluations: 1 }
        : result,
    );
    const other = await failureOf(runMake({ spec: "starter", seed: 7, candidates: 2 }, compact, { overrides: mixed }));
    expect(other.code).toBe("PIXEL_BUS_BASE_UNBUILDABLE");
  });

  test("every built candidate breaks a hard constraint: PIXEL_BUS_CONSTRAINT_UNMET naming it", async () => {
    const violating = rewriting((child, result) =>
      child.type === "pixel_bus.level_build" ? { ...result, violations: ["盲发 3 > blind_max 0"] } : result,
    );
    let submitted: readonly ChildCall[] = [];
    const failure = await failureOf(
      runMake({ spec: "starter", seed: 7, candidates: 2 }, compact, {
        overrides: violating,
        onSubmitted: (s) => (submitted = s),
      }),
    );
    expect([failure.code, failure.detail]).toEqual([
      "PIXEL_BUS_CONSTRAINT_UNMET",
      "2 个构造成功的候选都违反硬约束\n候选 0：盲发 3 > blind_max 0\n候选 1：盲发 3 > blind_max 0",
    ]);
    expect(keysOf(submitted, "pixel_bus.level_measure")).toEqual([]);
  });
});
