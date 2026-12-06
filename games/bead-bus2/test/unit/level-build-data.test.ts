// `level_build` 子 Job 结果的补传数据（B2-0010 §5「补传的数据」）：撤回的步、各起点结局与底稿读数、机制摆放明细、求解节点；
// 都是确定值，与构造结果的计数一致；加上体积上限（600 次评估）。
import { describe, expect, test } from "vitest";
import { LevelBuildResult } from "../../src/server/job-schemas.ts";
import { buildResultOf } from "../../src/server/make/children.ts";
import {
  DEFAULT_LAYOUT,
  DEFAULT_SEARCH,
  DIFFICULTY_MODELS,
  LAYOUTS,
  SEARCH_STRATEGIES,
} from "../../src/server/registries.ts";
import {
  Board,
  beadCounts,
  deriveFleet,
  drawTarget,
  type HardenBuilt,
  harden,
  judgeMechanisms,
  l2,
  MECHANISM_KINDS,
  overlaySpec,
  RETRACT_REASONS,
  resolveSpec,
  STREAMS,
  specPreset,
  type TraceStep,
} from "../../src/shared/index.ts";
import { presetGrid } from "./support/presets.ts";

/** 重机制、24×28 的 60 次评估（有撤回、有机制，约 1 秒）。 */
function run(evaluations: number) {
  const o = overlaySpec(specPreset("hard"), "heavy");
  if (!o.ok) throw new Error("overlay failed");
  const spec = resolveSpec(o.spec, "s24x28", DIFFICULTY_MODELS);
  const grid = presetGrid("s24x28");
  const r = harden({
    grid,
    fleet: deriveFleet(beadCounts(grid.rows), spec.seatCap),
    spec,
    model: l2,
    target: drawTarget(spec.difficulty, 5n),
    layout: LAYOUTS.get(DEFAULT_LAYOUT),
    search: SEARCH_STRATEGIES.get(DEFAULT_SEARCH),
    candidate: STREAMS.candidate(5n, 0),
    limits: { evaluations },
  });
  if (r.status !== "BUILT") throw new Error(r.status);
  return { r, grid, spec };
}

describe("level_build result data", () => {
  const { r, grid } = run(60);
  const wire = buildResultOf(0, r);
  if (wire.status !== "BUILT") throw new Error(wire.status);

  test("the wire shape passes the job contract and is deterministic", () => {
    expect(LevelBuildResult.parse(wire)).toEqual(wire);
    expect(JSON.stringify(buildResultOf(0, run(60).r))).toBe(JSON.stringify(wire));
  });

  test("retracted records agree with the per-reason counts and the trace", () => {
    expect(wire.retracted.length).toBeGreaterThan(0);
    const byReason = [0, 0, 0, 0, 0];
    for (const [, , op, reason] of wire.retracted)
      if (op !== "BASE") byReason[reason] = (byReason[reason] as number) + 1;
    expect(byReason).toEqual(RETRACT_REASONS.map((x) => r.retractions[x]));
    // 撤回与被接受的步合起来就是 trace（本实现的 trace 每次评估一条）。
    const accepted = r.trace.filter((s) => s.accepted).length;
    expect(wire.retracted.length + accepted).toBe(r.trace.length);
    const evaluations = wire.retracted.map((t) => t[0]);
    expect(evaluations).toEqual([...evaluations].sort((a, b) => a - b));
    for (const [, , , , wins, games] of wire.retracted) expect(wins === null).toBe(games === null);
  });

  test("start details list every start in order with its base quick reading", () => {
    expect(wire.start_details).toHaveLength(wire.starts);
    for (const d of wire.start_details) expect(d.wins === null).toBe(d.games === null);
    const base = r.trace.find((s: TraceStep) => s.op === "BASE" && s.start === 0);
    expect(wire.start_details[0]).toMatchObject({ wins: base?.wins, games: base?.games });
    expect(wire.start_details.filter((d) => d.end === "HARD")).toHaveLength(wire.hard_ends);
  });

  test("mechanism details agree with the mechanisms in the delivered level", () => {
    const m = wire.mechanisms;
    if (m === null) throw new Error("expected mechanism details");
    const board = Board.of({ width: grid.width, height: grid.height, rows: grid.rows, columns: r.columns });
    const counts = judgeMechanisms(board, r.witness).counts;
    expect(m.kinds.map((k) => k.kind)).toEqual([...MECHANISM_KINDS]);
    for (const k of m.kinds) {
      expect(k.placed, k.kind).toBe(counts[k.kind]);
      expect(m.items.filter((i) => i.kind === k.kind)).toHaveLength(k.placed);
      expect(k.reason === null, k.kind).toBe(k.placed >= k.wanted);
    }
    expect(m.kinds.reduce((s, k) => s + k.wanted, 0)).toBe(m.drawn);
    expect(m.drawn).toBeGreaterThanOrEqual(m.slots[0]);
    expect(m.drawn).toBeLessThanOrEqual(m.slots[1]);
    // 每个载车在终态关卡里确实带着对应的机制字段，位置与列号对得上。
    for (const i of m.items) {
      const car = r.columns[i.col]?.[i.pos];
      expect(car?.[i.kind], `${i.kind} ${i.car}`).toBeDefined();
      if (i.kind === "tunnel") expect(i.length).toBe(car?.tunnel);
      if (i.kind === "pair") expect(r.columns[i.mate?.col as number]?.[i.mate?.pos as number]?.pair).toBe(car?.pair);
    }
  });

  test("solver nodes are counted", () => {
    expect(wire.solver_nodes).toBeGreaterThan(0);
  });

  test("a spec without mechanisms has no mechanism details", () => {
    const spec = resolveSpec(specPreset("regular"), "s17x18", DIFFICULTY_MODELS);
    const g = presetGrid("s17x18");
    const plain = harden({
      grid: g,
      fleet: deriveFleet(beadCounts(g.rows), spec.seatCap),
      spec,
      model: l2,
      target: drawTarget(spec.difficulty, 5n),
      layout: LAYOUTS.get(DEFAULT_LAYOUT),
      search: SEARCH_STRATEGIES.get(DEFAULT_SEARCH),
      candidate: STREAMS.candidate(5n, 0),
      limits: { evaluations: 4 },
    });
    if (plain.status !== "BUILT") throw new Error(plain.status);
    expect(buildResultOf(0, plain)).toMatchObject({ mechanisms: null });
  });
});

describe("level_build result size (600 evaluations, B2-0010 §5)", () => {
  /** 一个满额的候选：600 次评估全部落在 trace 或撤回里（两个极端），数值取最长的写法。 */
  const worst = (retracted: boolean): HardenBuilt => {
    const { r } = run(2);
    const step = (i: number): TraceStep => ({
      evaluation: 400 + (i % 200),
      start: 37,
      op: "O4",
      target: "12-34",
      k: 4,
      accepted: !retracted,
      reason: retracted ? "BUDGET_EXHAUSTED" : null,
      wins: retracted ? 63 : 63,
      games: 64,
      loss: 0.123456789012345,
      extra: 0.234375,
      solverWitness: true,
    });
    const trace = Array.from({ length: 600 }, (_, i) => step(i));
    return {
      ...r,
      evaluations: 600,
      trace,
      retracted: retracted
        ? trace.map((t) => ({
            evaluation: t.evaluation,
            start: t.start,
            op: t.op,
            reason: "BUDGET_EXHAUSTED" as const,
            wins: 63,
            games: 64,
          }))
        : [],
    };
  };
  const size = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

  // 上限的理由：撤回元组最长约 22 字节（序号 3 位、起点 2 位、操作、原因序号、两个读数），取 24 字节 × 600 = 14.4 KB；
  // 整个结果最坏是 600 步全被接受（每步约 160 字节的既有轨迹），取 100 KB。64 个候选的撤回记录合计 ≤ 64 × 14.4 KB ≈ 920 KB 的
  // 理论上界，实际撤回只占评估的一小部分，在数百 KB 内。
  test("retracted records stay within 24 bytes each", () => {
    const wire = buildResultOf(0, worst(true));
    if (wire.status !== "BUILT") throw new Error(wire.status);
    expect(wire.retracted).toHaveLength(600);
    expect(size(wire.retracted)).toBeLessThanOrEqual(600 * 24);
  });

  test("a whole result at 600 evaluations stays within 100 KB in either extreme", () => {
    for (const retracted of [true, false]) {
      const wire = buildResultOf(0, worst(retracted));
      expect(size(wire), `retracted=${retracted}`).toBeLessThanOrEqual(100_000);
    }
  });
});
