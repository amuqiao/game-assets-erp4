// 难度读数（B2-0008 §1–§4、B2-0009 §3）：精测与按定义的朴素递归逐值相等（车位压力从 1 往上、关键步数、安全占比、
// 决策点、盲发、陷阱、可见贪心与全枚举的随机胜率）；快档是精测的结构部分；预算用完是未知（null），不给部分值；
// 三态区分；同输入同输出；跨评估复用（ReadingsMemo）在一串逐步改动的关上与每次从头算逐值相同，预算紧时只会更常已知。
import { describe, expect, test } from "vitest";
import {
  analyze,
  Board,
  blindAlong,
  type CarSpec,
  coreFor,
  dockPressure,
  greedyAtLeast,
  greedyWin,
  preciseReadings,
  quickReadings,
  ReadingsMemo,
  type RuleCore,
  rollouts,
  SplitMix64,
} from "../../src/shared/index.ts";
import { coreOf, layout, level, randomLevel, type TestLevel } from "./support/levels.ts";

const THREE_LAYERS = level(["c", "b", "a", "c", "b", "a"], [["a2"], ["b2"], ["c2"]]);
const EASY = level(["rrbb"], [["r2"], ["b2"]]);
const boardOf = (lv: TestLevel): Board => Board.of(layout(lv));

/** 合法后继：[列, 本步锁定数, 状态]（列号升序）。 */
function moves(core: RuleCore, s: Uint8Array): [number, number, Uint8Array][] {
  const out: [number, number, Uint8Array][] = [];
  for (let k = 0; k < core.columns; k++) {
    const t = core.dispatch(s, k);
    if (t !== null) out.push([k, core.unlockedBeads(s, 0) - core.unlockedBeads(t, 0), t]);
  }
  return out;
}

/** 朴素可达：未锁定珠子占格，从底行经空格 BFS；底行珠子或与到达的空格相邻的珠子走得出。 */
function reachableColors(lv: TestLevel, core: RuleCore, s: Uint8Array): Set<string> {
  const { width: W, height: H, rows } = lv.artwork;
  const g = core.board.geometry;
  const occupied = new Set<number>();
  for (let j = 0; j < g.beads; j++) if (core.beadUnlocked(s, 0, j)) occupied.add(g.beadCell[j] as number);
  const seen = new Set<number>();
  const queue: number[] = [];
  for (let c = 0; c < W; c++) {
    const cell = (H - 1) * W + c;
    if (!occupied.has(cell)) {
      seen.add(cell);
      queue.push(cell);
    }
  }
  const near = (cell: number): number[] => {
    const r = Math.floor(cell / W);
    const c = cell % W;
    return [r > 0 ? cell - W : -1, r < H - 1 ? cell + W : -1, c > 0 ? cell - 1 : -1, c < W - 1 ? cell + 1 : -1].filter(
      (x) => x >= 0,
    );
  };
  while (queue.length > 0) {
    const at = queue.shift() as number;
    for (const n of near(at))
      if (!occupied.has(n) && !seen.has(n)) {
        seen.add(n);
        queue.push(n);
      }
  }
  const out = new Set<string>();
  for (const cell of occupied)
    if (Math.floor(cell / W) === H - 1 || near(cell).some((n) => seen.has(n)))
      out.add((rows[Math.floor(cell / W)] as string)[cell % W] as string);
  return out;
}

/** 按定义的朴素读数（无表，小关才跑得动）。 */
function naive(lv: TestLevel) {
  const board = boardOf(lv);
  const at = (docks: number) => coreOf(lv, docks);
  const winWith = (core: RuleCore) => {
    const win = (s: Uint8Array): boolean => core.isWin(s, 0) || moves(core, s).some(([, , t]) => win(t));
    return win;
  };
  const core = at(5);
  const win = winWith(core);
  if (!win(core.initial())) return null;
  let dock = 0;
  for (let d = 1; d <= 5 && dock === 0; d++) if (winWith(at(d))(at(d).initial())) dock = d;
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
  const greedySteps = (s: Uint8Array): number => {
    let steps = 0;
    let cur = s;
    for (;;) {
      const m = moves(core, cur);
      if (m.length === 0) return steps;
      const top = Math.max(...m.map(([, l]) => l));
      cur = (m.find(([, l]) => l === top) as [number, number, Uint8Array])[2];
      steps++;
    }
  };
  const ptrs = (s: Uint8Array) => lv.columns.map((_, k) => core.pointer(s, 0, k));
  let s = core.initial();
  let critical = 0;
  let decisions = 0;
  let safe = 0;
  let blind = 0;
  let traps = 0;
  while (!core.isWin(s, 0)) {
    const reach = reachableColors(lv, core, s);
    const p = ptrs(s);
    const front = lv.columns.flatMap((column, k) => column.slice(p[k], (p[k] as number) + 2));
    if (front.length > 0 && !front.some((car) => reach.has(car.color))) blind++;
    const m = moves(core, s);
    const winners = m.filter(([, , t]) => win(t));
    if (m.length >= 2) {
      decisions++;
      safe += winners.length / m.length;
      if (winners.length === 1) critical++;
      for (const [, , t] of m) if (!win(t) && greedySteps(t) >= 2) traps++;
    }
    const top = Math.max(...winners.map(([, l]) => l));
    s = (winners.find(([, l]) => l === top) as [number, number, Uint8Array])[2];
  }
  return {
    dockPressure: dock,
    safeShare: decisions === 0 ? 1 : safe / decisions,
    critical,
    decisions,
    blindSteps: blind,
    traps,
    pGreedy: pGreedy(core.initial()),
    pRand: pRand(core.initial()),
    board,
  };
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
  });

describe("readings", () => {
  test("precise readings equal the naive definitions on random small levels (and quick is their structural part)", () => {
    let compared = 0;
    let pressures = new Set<number>();
    for (let seed = 1; seed <= 60; seed++) {
      const lv = small(seed);
      const want = naive(lv);
      const board = boardOf(lv);
      const precise = preciseReadings(board, { seed: 1 });
      if (want === null) {
        expect(precise.status, `seed ${seed}`).toBe("UNSOLVABLE");
        continue;
      }
      if (precise.status !== "SOLVED") throw new Error(`seed ${seed}: ${precise.status}`);
      const { board: _b, ...expected } = want;
      expect(precise.readings, `seed ${seed}`).toMatchObject({ ...expected, pRandExact: true });
      expect(precise.readings.pRand).toBeCloseTo(expected.pRand, 12);
      expect(precise.exact).toBe(true);
      const quick = quickReadings(board);
      if (quick.status !== "SOLVED") throw new Error(`seed ${seed}: quick ${quick.status}`);
      expect(quick.readings).toEqual({
        dockPressure: expected.dockPressure,
        safeShare: expected.safeShare,
        critical: expected.critical,
        decisions: expected.decisions,
      });
      pressures = pressures.add(expected.dockPressure);
      compared++;
    }
    expect(compared).toBeGreaterThan(40);
    expect(pressures.size).toBeGreaterThanOrEqual(2);
  });

  test("dock pressure goes up from D = 1; a known witness that wins under D settles D without search", () => {
    // r r b b in one row: each car fills at once → one dock suffices.
    expect(dockPressure(boardOf(EASY), 10_000)).toMatchObject({ status: "KNOWN", docks: 1 });
    // Layers c b a c b a with a two-seat car per colour: every car takes one bead and waits for the layer behind,
    // so all three are parked when the last arrives.
    expect(dockPressure(boardOf(THREE_LAYERS), 10_000)).toMatchObject({ status: "KNOWN", docks: 3 });
    // Two cars must wait: the top colour first → one waiting car plus the arriving one.
    const stacked = level(["a", "b", "c"], [["a1", "b1", "c1"]]);
    expect(dockPressure(boardOf(stacked), 10_000)).toMatchObject({ status: "KNOWN", docks: 3 });
    // With the witness, D = 3 is settled by replay; only D = 1 and 2 are searched (and proved unwinnable).
    const searched = dockPressure(boardOf(stacked), 10_000);
    const replayed = dockPressure(boardOf(stacked), 10_000, [0, 0, 0]);
    expect(replayed).toMatchObject({ status: "KNOWN", docks: 3 });
    expect(replayed.nodes).toBeLessThan(searched.nodes);
    // Out of budget before any D is found solvable → unknown, naming the D.
    expect(dockPressure(boardOf(stacked), 0)).toEqual({ status: "BUDGET_EXHAUSTED", docks: 1, nodes: 0 });
  });

  test("an exhausted budget makes the readings unknown, never partial; an unwinnable level is UNSOLVABLE", () => {
    // Without a witness and with no budget, winnability itself is unknown.
    expect(quickReadings(boardOf(small(7)), { nodeBudget: 0 })).toEqual({ status: "BUDGET_EXHAUSTED", nodes: 0 });
    // A witness proves winnability; with no budget, the line's sub-solves are unknown → all three readings null.
    const stacked = level(
      ["a", "b", "c", "d"],
      [
        ["a1", "b1"],
        ["c1", "d1"],
      ],
    );
    const known = quickReadings(boardOf(stacked), { nodeBudget: 0, witness: [1, 1, 0, 0] });
    expect(known).toMatchObject({
      status: "SOLVED",
      exact: false,
      readings: { dockPressure: null, safeShare: null, critical: null, decisions: null },
    });
    // The unknown readings say which reading, where, and which budget.
    expect(known.status === "SOLVED" && known.unknown).toEqual([
      "车位压力：D = 1 的求解用完 0 节点预算仍未判出可解与否",
      "关键步数、安全占比：首选获胜线第 1 步有分支用完 0 节点预算仍未判出胜负",
    ]);
    // Seven stacked colours in one column, top colour first: six cars park before the bottom colour arrives.
    const dead = level(["a", "b", "c", "d", "e", "f", "g"], [["a1", "b1", "c1", "d1", "e1", "f1", "g1"]]);
    expect(quickReadings(boardOf(dead)).status).toBe("UNSOLVABLE");
    expect(preciseReadings(boardOf(dead), { seed: 1 }).status).toBe("UNSOLVABLE");
  });

  test("base_blind along a sequence counts blind steps; full analysis gives exact p_rand, else Monte Carlo", () => {
    const stacked = level(["a", "b", "c"], [["a1", "b1", "c1"]]);
    expect(blindAlong(coreOf(stacked), [0, 0, 0])).toBe(1);
    expect(analyze(coreOf(EASY), { stateLimit: 100 })).toMatchObject({ status: "COMPLETE", win: true, pRand: 1 });
    expect(analyze(coreOf(small(3)), { stateLimit: 1 })).toEqual({ status: "STATE_LIMIT", states: 1 });
    const limited = preciseReadings(boardOf(small(3)), { seed: 5, stateLimit: 1, rollouts: 64 });
    if (limited.status !== "SOLVED") throw new Error(limited.status);
    expect(limited.readings.pRandExact).toBe(false);
    expect(limited.readings.states).toBeNull();
    // readings exactness covers the structural readings only; Monte Carlo is flagged by pRandExact alone.
    expect(limited.exact).toBe(true);
    expect(limited.unknown).toEqual([]);
    const core = coreOf(small(3));
    expect(limited.readings.pRand).toBe(rollouts(core, core.initial(), 64, 5));
  });

  test("the readings memo reused across a chain of edited levels agrees with fresh readings", () => {
    // Each step moves one car to another place (like the hardening operations), so consecutive levels share long
    // column suffixes and the memo's tables are partly valid. With a large budget both are exact and must be equal;
    // with a tight budget every reading the fresh run knows, the memo run knows with the same value.
    let compared = 0;
    let moreKnown = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const lv = small(seed);
      const rng = new SplitMix64(BigInt(seed) * 7919n);
      let columns: CarSpec[][] = lv.columns.map((c) => [...c]);
      const roomy = new ReadingsMemo();
      const tight = new ReadingsMemo();
      for (let step = 0; step < 25; step++) {
        const board = Board.of({ ...layout(lv), columns });
        const fresh = quickReadings(board, { nodeBudget: 1_000_000 });
        expect(quickReadings(board, { nodeBudget: 1_000_000, memo: roomy }), `seed ${seed} step ${step}`).toEqual({
          ...fresh,
          nodes: expect.any(Number),
        });
        const freshTight = quickReadings(board, { nodeBudget: 40 });
        const memoTight = quickReadings(board, { nodeBudget: 40, memo: tight });
        if (freshTight.status !== "BUDGET_EXHAUSTED") expect(memoTight.status).toBe(freshTight.status);
        if (freshTight.status === "SOLVED" && memoTight.status === "SOLVED") {
          for (const [key, value] of Object.entries(freshTight.readings))
            if (value !== null) expect(memoTight.readings[key as keyof typeof memoTight.readings]).toBe(value);
          if (!freshTight.exact && memoTight.exact) moreKnown++;
        }
        compared++;
        // Move one car: take it out of its column and put it somewhere in a (possibly other) column (on fresh arrays,
        // as the hardening does; the memo keeps its own copy either way).
        columns = columns.map((c) => [...c]);
        const from = rng.below(columns.length);
        const source = columns[from] as CarSpec[];
        if (source.length <= 1) continue;
        const [car] = source.splice(rng.below(source.length), 1) as [CarSpec];
        const to = rng.below(columns.length);
        const target = columns[to] as CarSpec[];
        target.splice(rng.below(target.length + 1), 0, car);
      }
    }
    expect(compared).toBeGreaterThan(500);
    console.info("readings memo: tight-budget evaluations made exact only by reuse", moreKnown);
  });

  test("greedyAtLeast decides p_greedy ≥ m exactly like the exact value, with and without reuse", () => {
    let decided = 0;
    let both = 0;
    for (let seed = 1; seed <= 120; seed++) {
      const board = boardOf(small(seed));
      const core = coreFor(board);
      const exact = greedyWin(core, 1_000_000);
      if (exact.status !== "KNOWN") throw new Error("exact greedy unknown");
      const memo = new ReadingsMemo();
      memo.advance(board);
      for (const m of [0.01, 0.1, 0.25, 1 / 3, 0.5, exact.value, 0.75, 0.99, 1]) {
        const fresh = greedyAtLeast(core, m, 1_000_000);
        const reused = greedyAtLeast(core, m, 1_000_000, memo);
        expect(fresh, `seed ${seed} m ${m}`).toMatchObject({ status: "KNOWN", ok: exact.value >= m });
        expect(reused).toMatchObject({ status: "KNOWN", ok: exact.value >= m });
        if (exact.value >= m && exact.value < 1) both++;
        decided++;
      }
      // The values it stores are exact: the full computation on the same memo agrees.
      expect(greedyWin(core, 1_000_000, memo)).toMatchObject({ status: "KNOWN", value: exact.value });
    }
    expect(decided).toBe(120 * 9);
    expect(both).toBeGreaterThan(50);
  });

  test("the same input gives the same readings", () => {
    const board = boardOf(small(11));
    expect(preciseReadings(board, { seed: 9 })).toEqual(preciseReadings(board, { seed: 9 }));
    expect(quickReadings(board)).toEqual(quickReadings(board));
  });
});
