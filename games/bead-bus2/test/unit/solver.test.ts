// 精确求解（B2-0009 §2、§4）：三态、按车位数 D 求解、与朴素穷举对拍有解性、共用转置表不改变结论、
// 从中途局面接着求解、可解性对 D 单调、见证复核（先重放再搜索）、确定性。
import { describe, expect, test } from "vitest";
import { Board, outcomeTable, type RuleCore, replay, solve, verify } from "../../src/shared/index.ts";
import { coreOf, layout, level, randomLevel, sprinkleMechanisms, type TestLevel } from "./support/levels.ts";

/** 三层交错：至少两辆车同时等（ERP2 measure.test.ts:42、:153）。 */
const THREE_LAYERS = level(["c", "b", "a", "c", "b", "a"], [["a2"], ["b2"], ["c2"]]);
const EASY = level(["rrbb"], [["r2"], ["b2"]]);

/** 无记忆穷举：试遍全部合法序列。 */
function naiveSolvable(core: RuleCore, s: Uint8Array): boolean {
  if (core.isWin(s, 0)) return true;
  for (let k = 0; k < core.columns; k++) {
    const t = core.dispatch(s, k);
    if (t !== null && naiveSolvable(core, t)) return true;
  }
  return false;
}

/** 随机小关：车 ≤ 10、2–3 列、画 ≤ 8×8；一行一带层层交错，无解与陷阱更常见。 */
const small = (seed: number): TestLevel =>
  randomLevel(seed, {
    empty: 0,
    bandRows: 1,
    w: [1, 4],
    h: [3, 8],
    colors: [2, 4],
    columns: [2, 3],
    maxSeats: 4,
    maxCars: 10,
  });

describe("solve", () => {
  test("three outcomes: a witness that wins, a proof of none, or an exhausted budget", () => {
    // With D docks a dispatch needs a free dock first: the third car can go only when D ≥ 3.
    expect(solve(coreOf(THREE_LAYERS, 1), { nodeBudget: 10_000 }).status).toBe("UNSOLVABLE");
    expect(solve(coreOf(THREE_LAYERS, 2), { nodeBudget: 10_000 }).status).toBe("UNSOLVABLE");
    const solved = solve(coreOf(THREE_LAYERS, 3), { nodeBudget: 10_000 });
    expect(solved.status).toBe("SOLVED");
    if (solved.status !== "SOLVED") return;
    const run = replay(coreOf(THREE_LAYERS, 3), solved.witness);
    expect(run).toEqual({ won: true, refusedAt: -1, peakWaiting: 2 });
    expect(solve(coreOf(THREE_LAYERS, 3), { nodeBudget: 1 }).status).toBe("BUDGET_EXHAUSTED");
    // Five waiting red cars hold all 5 docks before the blue one: impossible without a sixth dock.
    const blocked = level(["r", "r", "r", "r", "r", "b"], [["r1", "r1", "r1", "r1", "r1", "b1"]]);
    expect(solve(coreOf(blocked), { nodeBudget: 10_000 }).status).toBe("UNSOLVABLE");
    expect(solve(coreOf(blocked, 6), { nodeBudget: 10_000 }).status).toBe("SOLVED");
  });

  test("every step of a witness stays within the D docks", () => {
    for (let seed = 1; seed <= 300; seed++) {
      const lv = small(seed);
      const docks = 1 + (seed % 5);
      const core = coreOf(lv, docks);
      const r = solve(core, { nodeBudget: 100_000 });
      if (r.status !== "SOLVED") continue;
      const run = replay(core, r.witness);
      expect(run.won).toBe(true);
      expect(run.peakWaiting).toBeLessThanOrEqual(docks);
      expect(r.witness.length).toBe(lv.columns.flat().length);
    }
  });

  test("solvability agrees with memoryless exhaustive search on 2 000 random small levels", () => {
    const counts = { SOLVED: 0, UNSOLVABLE: 0 };
    for (let seed = 1; seed <= 2000; seed++) {
      const core = coreOf(small(seed), 1 + (seed % 2));
      const r = solve(core, { nodeBudget: 1_000_000 });
      expect(r.status).not.toBe("BUDGET_EXHAUSTED");
      expect(r.status === "SOLVED", `seed ${seed}`).toBe(naiveSolvable(core, core.initial()));
      counts[r.status as "SOLVED" | "UNSOLVABLE"]++;
    }
    expect(counts.SOLVED).toBeGreaterThan(1000);
    expect(counts.UNSOLVABLE).toBeGreaterThan(80);
  });

  test("with freezes, pairs, mysteries and tunnels: solvability agrees with exhaustive search over every column", () => {
    const counts = { SOLVED: 0, UNSOLVABLE: 0, pairs: 0, freezes: 0 };
    for (let seed = 1; seed <= 1500; seed++) {
      const lv = sprinkleMechanisms(small(seed), seed);
      const core = coreOf(lv, 2 + (seed % 2));
      const r = solve(core, { nodeBudget: 1_000_000 });
      expect(r.status).not.toBe("BUDGET_EXHAUSTED");
      // The exhaustive search taps every column, the pair's second column too: the solver's lead-only moves lose nothing.
      expect(r.status === "SOLVED", `seed ${seed}`).toBe(naiveSolvable(core, core.initial()));
      if (r.status === "SOLVED") {
        const groups = lv.columns.flat().length - lv.columns.flat().filter((c) => c.pair !== undefined).length / 2;
        expect(r.witness.length, `seed ${seed}`).toBe(groups);
        expect(replay(core, r.witness).won, `seed ${seed}`).toBe(true);
      }
      counts[r.status as "SOLVED" | "UNSOLVABLE"]++;
      if (lv.columns.flat().some((c) => c.pair !== undefined)) counts.pairs++;
      if (lv.columns.flat().some((c) => c.freeze !== undefined)) counts.freezes++;
    }
    expect(counts.SOLVED).toBeGreaterThan(300);
    expect(counts.UNSOLVABLE).toBeGreaterThan(300);
    expect(counts.pairs).toBeGreaterThan(500);
    expect(counts.freezes).toBeGreaterThan(500);
  });

  test("a pair dispatched from either of its columns settles the same, cars in column order", () => {
    const lv = level(
      ["ab", "ba"],
      [
        ["a1px", "b1"],
        ["b1px", "a1"],
      ],
    );
    const core = coreOf(lv);
    const s = core.initial();
    expect(core.isGroupLead(s, 0, 0)).toBe(true);
    expect(core.isGroupLead(s, 0, 1)).toBe(false);
    const from0 = core.dispatch(s, 0) as Uint8Array;
    expect(core.dispatch(s, 1)).toEqual(from0);
    expect([core.pointer(from0, 0, 0), core.pointer(from0, 0, 1), core.dispatched(from0, 0)]).toEqual([1, 1, 2]);
    // One free dock is not enough for a pair.
    expect(coreOf(lv, 1).canDispatch(s, 0, 0)).toBe(false);
  });

  test("a shared transposition table never changes a conclusion", () => {
    for (let seed = 1; seed <= 150; seed++) {
      const core = coreOf(small(seed));
      const root = solve(core, { nodeBudget: 100_000 });
      if (root.status !== "SOLVED") continue;
      const table = outcomeTable(core);
      let s = core.initial();
      for (const col of root.witness) {
        for (let k = 0; k < core.columns; k++) {
          const t = core.dispatch(s, k);
          if (t === null) continue;
          const shared = solve(core, { nodeBudget: 100_000, table, start: t });
          const fresh = solve(core, { nodeBudget: 100_000, start: t });
          expect(shared.status, `seed ${seed}`).toBe(fresh.status);
          if (shared.status === "SOLVED") {
            // The witness continues from the start position and wins.
            let u: Uint8Array | null = t;
            for (const m of shared.witness) u = u === null ? null : core.dispatch(u, m);
            expect(u !== null && core.isWin(u, 0)).toBe(true);
          }
        }
        s = core.dispatch(s, col) as Uint8Array;
      }
    }
  });

  test("solvability is monotone in the docks: D solvable ⇒ D + 1 solvable", () => {
    let tightened = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const lv = small(seed);
      const status = [1, 2, 3, 4, 5].map((d) => solve(coreOf(lv, d), { nodeBudget: 200_000 }).status);
      expect(status).not.toContain("BUDGET_EXHAUSTED");
      for (let d = 0; d < 4; d++)
        if (status[d] === "SOLVED") expect(status[d + 1], `seed ${seed} docks ${d + 1}`).toBe("SOLVED");
      if (status[0] === "UNSOLVABLE" && status[4] === "SOLVED") tightened++;
    }
    expect(tightened).toBeGreaterThan(10);
  });

  test("verify replays a winning witness without searching, and searches when the witness loses", () => {
    const board = Board.of(layout(THREE_LAYERS));
    const solved = solve(coreOf(THREE_LAYERS), { nodeBudget: 10_000 });
    if (solved.status !== "SOLVED") throw new Error("THREE_LAYERS is solvable with 5 docks");
    expect(verify(board, solved.witness, 10_000)).toEqual({ status: "SOLVED", witness: solved.witness, nodes: 0 });
    // A witness that does not even dispatch every car: the solver takes over and finds one.
    const searched = verify(board, [0], 10_000);
    expect(searched.status).toBe("SOLVED");
    expect(searched.nodes).toBeGreaterThan(0);
    if (searched.status === "SOLVED") expect(replay(coreOf(THREE_LAYERS), searched.witness).won).toBe(true);
    // Five reds before the blue one cannot win with 5 docks: replay fails and the search proves it.
    const blocked = level(["r", "r", "r", "r", "r", "b"], [["r1", "r1", "r1", "r1", "r1", "b1"]]);
    expect(verify(Board.of(layout(blocked)), [0, 0, 0, 0, 0, 0], 10_000).status).toBe("UNSOLVABLE");
    expect(verify(board, [0], 1).status).toBe("BUDGET_EXHAUSTED");
  });

  test("the same level gives the same witness and node count", () => {
    const lv = small(42);
    expect(solve(coreOf(lv), { nodeBudget: 100_000 })).toEqual(solve(coreOf(lv), { nodeBudget: 100_000 }));
    expect(solve(coreOf(EASY), { nodeBudget: 10 })).toEqual({ status: "SOLVED", witness: [0, 1], nodes: 2 });
  });
});
