// 出关骨架（不登记，B2-0014 §1.1）：停止规则的序贯首段、挑选规则对无精测读数候选的现行处理（Q10-5）、车位单调性质
// （B2-0009 §2 性质 M：D 下赢的序列在 D + 1 … 5 下照样赢；dockFeasible(D) 对 D 单调不减）。
import { describe, expect, test } from "vitest";
import { type BuildRecord, type Measurement, rankCandidates } from "../../src/server/index.ts";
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
  coreFor,
  DOCKS,
  deriveFleet,
  dockFeasible,
  drawTarget,
  harden,
  l2,
  replay,
  resolveSpec,
  STREAMS,
  solve,
  specPreset,
} from "../../src/shared/index.ts";
import { layout, randomLevel } from "./support/levels.ts";
import { presetGrid } from "./support/presets.ts";

describe("stop rules", () => {
  test.each([
    [12, 6],
    [3, 2],
  ])("sequential quick tests with %i games first play max(2, ⌊quick ÷ 2⌋) = %i", (games, first) => {
    const spec = resolveSpec(specPreset("regular"), "s24x28", DIFFICULTY_MODELS);
    const grid = presetGrid("s24x28");
    const r = harden({
      grid,
      fleet: deriveFleet(beadCounts(grid.rows), spec.seatCap),
      spec,
      model: l2,
      target: drawTarget(spec.difficulty, 3n),
      layout: LAYOUTS.get(DEFAULT_LAYOUT),
      search: SEARCH_STRATEGIES.get(DEFAULT_SEARCH),
      candidate: STREAMS.candidate(3n, 0),
      limits: { evaluations: 25, games, sequential: true },
    });
    if (r.status !== "BUILT") throw new Error(r.detail);
    const played = new Set(r.trace.filter((s) => s.op !== "BASE" && s.games !== null).map((s) => s.games));
    expect(played.size).toBeGreaterThan(0);
    for (const n of played) expect([first, games]).toContain(n);
    // Base levels always play the full quick count.
    for (const s of r.trace.filter((t) => t.op === "BASE" && t.games !== null)) expect(s.games).toBe(games);
  });
});

describe("picking (Q10-5, current behaviour kept)", () => {
  const spec = resolveSpec(specPreset("easy"), "s24x28", DIFFICULTY_MODELS);
  const built = (index: number, loss: number) =>
    ({
      index,
      status: "BUILT",
      layout: DEFAULT_LAYOUT,
      start: 0,
      starts: 1,
      columns: [[{ color: "a", seats: 1 }]],
      witness: [0],
      quick: { wins: 64, games: 64 },
      extra: null,
      loss,
      direction: "easy",
      reached: false,
      base_loss: loss,
      evaluations: 1,
      retractions: { unsolvable: 0, budget_exhausted: 0, constraint: 0, loss_up: 0, crossed: 0 },
      extra_tests: 0,
      hard_ends: 0,
      cache: { visits: 1, misses: 1 },
      dock_checks: { replayed: 1, solved: 0, infeasible: 0, budget: 0 },
      trace: [],
      retracted: [],
      start_details: [],
      mechanisms: null,
      solver_nodes: 0,
      violations: [],
    }) as BuildRecord;
  const noReadings = (index: number): Measurement => ({
    index,
    status: "BUDGET_EXHAUSTED",
    readings: null,
    exact: false,
    deep: null,
  });

  test("a candidate measured without readings or not measured at all is never picked (Q10-5)", () => {
    const builds = [built(0, 0.1), built(1, 0.2), built(2, 0.3)];
    const measurements = new Map<number, Measurement>([[1, noReadings(1)]]);
    expect(rankCandidates(builds, measurements, 0.9, spec)).toEqual([]);
    expect(rankCandidates([...builds].reverse(), measurements, 0.9, spec)).toEqual([]);
  });
});

describe("dock monotonicity (property M)", () => {
  test("a sequence that wins with D docks wins with D + 1 … 5; dockFeasible(D) never turns false as D grows", () => {
    let checked = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const lv = randomLevel(seed, { w: [3, 5], h: [3, 6], colors: [2, 4], columns: [2, 3], maxSeats: 3, maxCars: 12 });
      const board = Board.of(layout(lv));
      const solved = solve(coreFor(board), { nodeBudget: 100_000 });
      if (solved.status !== "SOLVED") continue;
      const feasible: boolean[] = [];
      for (let d = 1; d <= DOCKS; d++) {
        const r = dockFeasible(board, d, solved.witness, 100_000);
        expect(r.status, `seed ${seed}, D ${d}`).not.toBe("BUDGET_EXHAUSTED");
        feasible.push(r.status === "FEASIBLE");
        const atD = solve(coreFor(board, d), { nodeBudget: 100_000 });
        if (atD.status !== "SOLVED") continue;
        for (let more = d; more <= DOCKS; more++)
          expect(replay(coreFor(board, more), atD.witness).won, `seed ${seed}, ${d} → ${more}`).toBe(true);
        checked++;
      }
      for (let d = 1; d < DOCKS; d++) if (feasible[d - 1]) expect(feasible[d], `seed ${seed}`).toBe(true);
    }
    expect(checked).toBeGreaterThan(30);
  });
});
