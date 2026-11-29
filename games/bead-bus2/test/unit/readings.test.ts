// 难度读数（B2-0007 §3、B2-0008 §2、B2-0011 §3）：全枚举与按定义的朴素递归逐值相等，便宜档与全枚举一致（pRand 在
// 蒙特卡洛误差内），预算用完是一等结果，minDocks 逐 D 三态，贪心玩家不偷看，一眼能过的关随机乱点总能赢。
import { describe, expect, test } from "vitest";
import {
  analyze,
  Board,
  minDocks,
  quickReadings,
  type Readings,
  type RuleCore,
  rollouts,
} from "../../src/shared/index.ts";
import { coreOf, layout, level, randomLevel, type TestLevel } from "./support/levels.ts";

const THREE_LAYERS = level(["c", "b", "a", "c", "b", "a"], [["a2"], ["b2"], ["c2"]]);
const EASY = level(["rrbb"], [["r2"], ["b2"]]);

/** 合法后继：[列, 本步锁定数, 状态]。 */
function moves(core: RuleCore, s: Uint8Array): [number, number, Uint8Array][] {
  const out: [number, number, Uint8Array][] = [];
  for (let k = 0; k < core.columns; k++) {
    const t = core.dispatch(s, k);
    if (t !== null) out.push([k, core.unlockedBeads(s, 0) - core.unlockedBeads(t, 0), t]);
  }
  return out;
}

/** 按定义的朴素读数（无表，小关才跑得动）。 */
function naive(core: RuleCore): Readings | null {
  const win = (s: Uint8Array): boolean => core.isWin(s, 0) || moves(core, s).some(([, , t]) => win(t));
  const pRand = (s: Uint8Array): number => {
    if (core.isWin(s, 0)) return 1;
    const m = moves(core, s);
    return m.length === 0 ? 0 : m.reduce((sum, [, , t]) => sum + pRand(t), 0) / m.length;
  };
  const pGreedy = (s: Uint8Array): number => {
    if (core.isWin(s, 0)) return 1;
    const m = moves(core, s);
    if (m.length === 0) return 0;
    const top = Math.max(...m.map(([, l]) => l));
    const best = m.filter(([, l]) => l === top);
    return best.reduce((sum, [, , t]) => sum + pGreedy(t), 0) / best.length;
  };
  let s = core.initial();
  if (!win(s)) return null;
  let critical = 0;
  while (!core.isWin(s, 0)) {
    const m = moves(core, s);
    const winners = m.filter(([, , t]) => win(t));
    if (m.length >= 2 && winners.length === 1) critical++;
    const top = Math.max(...winners.map(([, l]) => l));
    s = (winners.find(([, l]) => l === top) as [number, number, Uint8Array])[2];
  }
  return { pRand: pRand(core.initial()), pGreedy: pGreedy(core.initial()), critical };
}

const small = (seed: number): TestLevel =>
  randomLevel(seed, {
    empty: 0,
    bandRows: 1,
    w: [1, 4],
    h: [3, 7],
    colors: [2, 4],
    columns: [2, 3],
    maxSeats: 4,
    maxCars: 9,
    waitCapacity: 1 + (seed % 3),
  });

describe("readings", () => {
  test("full analysis equals the readings by definition, value for value", () => {
    let traps = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const core = coreOf(small(seed));
      const full = analyze(core, { stateLimit: 200_000 });
      expect(full.status).toBe("COMPLETE");
      if (full.status !== "COMPLETE") continue;
      const expected = naive(core);
      expect(full.win).toBe(expected !== null);
      if (expected === null || full.readings === null) continue;
      expect(full.readings.critical, `seed ${seed}`).toBe(expected.critical);
      expect(full.readings.pGreedy).toBeCloseTo(expected.pGreedy, 12);
      expect(full.readings.pRand).toBeCloseTo(expected.pRand, 12);
      if (expected.critical > 0 && expected.pGreedy < 1) traps++;
    }
    expect(traps).toBeGreaterThan(5);
  });

  test("the cheap tier agrees with full analysis: critical and pGreedy exactly, pRand within Monte-Carlo error", () => {
    for (let seed = 1; seed <= 200; seed++) {
      const core = coreOf(small(seed));
      const full = analyze(core, { stateLimit: 200_000 });
      const quick = quickReadings(core, { nodeBudget: 200_000, rollouts: 1024, seed });
      if (full.status !== "COMPLETE") throw new Error("small levels enumerate");
      expect(quick.status).toBe(full.win ? "SOLVED" : "UNSOLVABLE");
      if (quick.status !== "SOLVED" || full.readings === null) continue;
      expect(quick.readings.critical, `seed ${seed}`).toBe(full.readings.critical);
      expect(quick.readings.pGreedy).toBeCloseTo(full.readings.pGreedy, 12);
      // 1 024 games: standard error ≤ 0.016; 5 standard errors.
      expect(Math.abs(quick.readings.pRand - full.readings.pRand), `seed ${seed}`).toBeLessThan(0.08);
    }
  });

  test("hand-checked levels: an easy one and the three layers", () => {
    expect(analyze(coreOf(EASY), { stateLimit: 100 })).toEqual({
      status: "COMPLETE",
      win: true,
      readings: { pRand: 1, pGreedy: 1, critical: 0 },
      states: 4,
    });
    // Cap 2: every order of the three cars wins (worked through by hand); cap 1: none.
    const two = analyze(coreOf(THREE_LAYERS, 2), { stateLimit: 100 });
    expect(two).toMatchObject({ status: "COMPLETE", win: true, readings: { pRand: 1, pGreedy: 1, critical: 0 } });
    expect(analyze(coreOf(THREE_LAYERS, 1), { stateLimit: 100 })).toMatchObject({
      status: "COMPLETE",
      win: false,
      readings: null,
    });
  });

  test("an exhausted budget is a first-class result, never a partial reading", () => {
    const lv = randomLevel(5, {
      w: [10, 10],
      h: [10, 10],
      colors: [4, 4],
      columns: [3, 3],
      maxSeats: 6,
      waitCapacity: 3,
    });
    const core = coreOf(lv);
    expect(quickReadings(core, { nodeBudget: 2, rollouts: 8, seed: 1 })).toEqual({
      status: "BUDGET_EXHAUSTED",
      nodes: 2,
    });
    expect(analyze(core, { stateLimit: 3 })).toEqual({ status: "STATE_LIMIT", states: 3 });
    expect(minDocks(Board.of(layout(lv)), { nodeBudget: 1 })).toEqual({ status: "BUDGET_EXHAUSTED", docks: 5 });
  });

  test("minDocks: the fewest docks without a wait cap, never above cap + 1 for a level solvable under its cap", () => {
    expect(minDocks(Board.of(layout(THREE_LAYERS)), { nodeBudget: 10_000 })).toEqual({ status: "KNOWN", minDocks: 3 });
    expect(minDocks(Board.of(layout(EASY)), { nodeBudget: 10_000 })).toEqual({ status: "KNOWN", minDocks: 1 });
    for (let seed = 1; seed <= 200; seed++) {
      const lv = small(seed);
      const full = analyze(coreOf(lv), { stateLimit: 200_000 });
      if (full.status !== "COMPLETE" || !full.win) continue;
      const r = minDocks(Board.of(layout(lv)), { nodeBudget: 200_000 });
      expect(r.status).toBe("KNOWN");
      if (r.status === "KNOWN") expect(r.minDocks).toBeLessThanOrEqual(lv.waitCapacity + 1);
    }
  });

  test("the greedy player does not peek: recolouring cars at position ≥ 2 leaves its choice unchanged (D3-25)", () => {
    for (let seed = 1; seed <= 200; seed++) {
      const lv = randomLevel(seed, {
        w: [3, 6],
        h: [3, 6],
        colors: [3, 4],
        columns: [2, 3],
        maxSeats: 3,
        waitCapacity: 4,
      });
      const keys = [...new Set(lv.artwork.rows.join("").replaceAll(".", ""))];
      // Back cars take other colours (conservation does not matter for the choice of this step).
      const peeked: TestLevel = {
        ...lv,
        columns: lv.columns.map((column) =>
          column.map((car, i) =>
            i >= 2 ? { ...car, color: keys[(keys.indexOf(car.color) + 1) % keys.length] as string } : car,
          ),
        ),
      };
      const choice = (t: TestLevel) => {
        const core = coreOf(t);
        const m = moves(core, core.initial());
        const top = Math.max(...m.map(([, l]) => l));
        return m.filter(([, l]) => l === top).map(([k]) => k);
      };
      expect(choice(peeked), `seed ${seed}`).toEqual(choice(lv));
    }
  });

  test("a level anyone can win: random clicking always wins", () => {
    const core = coreOf(EASY);
    expect(rollouts(core, core.initial(), 200, 7)).toBe(1);
  });

  test("Monte-Carlo readings are deterministic for a seed", () => {
    const core = coreOf(small(11));
    const a = quickReadings(core, { nodeBudget: 200_000, rollouts: 256, seed: 99 });
    expect(quickReadings(core, { nodeBudget: 200_000, rollouts: 256, seed: 99 })).toEqual(a);
  });
});
