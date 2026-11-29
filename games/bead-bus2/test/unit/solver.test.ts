// 精确求解（B2-0007 §2、B2-0011 §3）：三态、等待上限小关、与朴素穷举对拍有解性、共用转置表不改变结论、
// 从中途局面接着求解、可解性对上限单调、确定性。
import { describe, expect, test } from "vitest";
import { outcomeTable, type RuleCore, replay, solve } from "../../src/shared/index.ts";
import { coreOf, level, randomLevel, type TestLevel } from "./support/levels.ts";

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
const small = (seed: number, waitCapacity?: number): TestLevel =>
  randomLevel(seed, {
    empty: 0,
    bandRows: 1,
    w: [1, 4],
    h: [3, 8],
    colors: [2, 4],
    columns: [2, 3],
    maxSeats: 4,
    maxCars: 10,
    ...(waitCapacity === undefined ? {} : { waitCapacity }),
  });

describe("solve", () => {
  test("three outcomes: a witness that wins, a proof of none, or an exhausted budget", () => {
    expect(solve(coreOf(THREE_LAYERS, 1), { nodeBudget: 10_000 }).status).toBe("UNSOLVABLE");
    const solved = solve(coreOf(THREE_LAYERS, 2), { nodeBudget: 10_000 });
    expect(solved.status).toBe("SOLVED");
    if (solved.status !== "SOLVED") return;
    const run = replay(coreOf(THREE_LAYERS, 2), solved.witness);
    expect(run).toEqual({ won: true, refusedAt: -1, peakWaiting: 2 });
    expect(solve(coreOf(THREE_LAYERS, 2), { nodeBudget: 1 }).status).toBe("BUDGET_EXHAUSTED");
    // Five waiting red cars would be needed before the blue one: impossible within any cap ≤ 4.
    const blocked = level(["r", "r", "r", "r", "r", "b"], [["r1", "r1", "r1", "r1", "r1", "b1"]]);
    expect(solve(coreOf(blocked, 4), { nodeBudget: 10_000 }).status).toBe("UNSOLVABLE");
  });

  test("every step of a witness stays within the wait capacity", () => {
    for (let seed = 1; seed <= 300; seed++) {
      const lv = small(seed);
      const core = coreOf(lv);
      const r = solve(core, { nodeBudget: 100_000 });
      if (r.status !== "SOLVED") continue;
      const run = replay(core, r.witness);
      expect(run.won).toBe(true);
      expect(run.peakWaiting).toBeLessThanOrEqual(lv.waitCapacity);
      expect(r.witness.length).toBe(lv.columns.flat().length);
    }
  });

  test("solvability agrees with memoryless exhaustive search on 2 000 random small levels", () => {
    const counts = { SOLVED: 0, UNSOLVABLE: 0 };
    for (let seed = 1; seed <= 2000; seed++) {
      const core = coreOf(small(seed, 1 + (seed % 2)));
      const r = solve(core, { nodeBudget: 1_000_000 });
      expect(r.status).not.toBe("BUDGET_EXHAUSTED");
      expect(r.status === "SOLVED", `seed ${seed}`).toBe(naiveSolvable(core, core.initial()));
      counts[r.status as "SOLVED" | "UNSOLVABLE"]++;
    }
    expect(counts.SOLVED).toBeGreaterThan(1000);
    expect(counts.UNSOLVABLE).toBeGreaterThan(80);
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

  test("solvability is monotone in the wait capacity: c solvable ⇒ c + 1 solvable", () => {
    let tightened = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const lv = small(seed, 1);
      const status = [1, 2, 3, 4].map((c) => solve(coreOf(lv, c), { nodeBudget: 200_000 }).status);
      expect(status).not.toContain("BUDGET_EXHAUSTED");
      for (let c = 0; c < 3; c++)
        if (status[c] === "SOLVED") expect(status[c + 1], `seed ${seed} cap ${c + 1}`).toBe("SOLVED");
      if (status[0] === "UNSOLVABLE" && status[3] === "SOLVED") tightened++;
    }
    expect(tightened).toBeGreaterThan(10);
  });

  test("the same level gives the same witness and node count", () => {
    const lv = small(42);
    expect(solve(coreOf(lv), { nodeBudget: 100_000 })).toEqual(solve(coreOf(lv), { nodeBudget: 100_000 }));
    expect(solve(coreOf(EASY), { nodeBudget: 10 })).toEqual({ status: "SOLVED", witness: [0, 1], nodes: 2 });
  });
});
