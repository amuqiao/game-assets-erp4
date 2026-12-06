// 受控加难 O1–O4（B2-0007 §3–§6）：操作的修补保持「各列是 S 的子序列」；加难结果可解、车队不变、快测 L2 胜率可复算
// （公共随机数）；加测只用 g = 64..255；到达即停、偏难结束本起点；接受 / 撤回 / 锚点 / 最好状态的规则；盲发上限与车位
// 余量是硬约束；构造失败按候选报 BASE_UNBUILDABLE；提前判负开 / 关结果相同；同输入逐字节同输出。
import { describe, expect, test } from "vitest";
import {
  DEFAULT_LAYOUT,
  DEFAULT_SEARCH,
  DIFFICULTY_MODELS,
  LAYOUTS,
  SEARCH_STRATEGIES,
} from "../../src/server/registries.ts";
import { buildCandidate, measureCandidate } from "../../src/server/search/tasks.ts";
import {
  Arrangement,
  Board,
  beadCounts,
  betterState,
  blindAlong,
  type CarSpec,
  candidates,
  coreFor,
  DEEP_DEFAULTS,
  DOCKS,
  deriveFleet,
  dockPressure,
  drawTarget,
  gameSeeds,
  type HardenBuilt,
  harden,
  hardenLimits,
  improvesOn,
  judgeMove,
  L2_MODEL,
  l2,
  lossOf,
  Mulberry32,
  meanSeatsOf,
  OP_MIX,
  type OpContext,
  type OperationKey,
  Player,
  PolicyCache,
  paired,
  replay,
  resolveSpec,
  type ScoredOperation,
  type SpecInput,
  SplitMix64,
  STREAMS,
  significantlyHard,
  solve,
  specPreset,
} from "../../src/shared/index.ts";
import { presetGrid } from "./support/presets.ts";

const isSubsequence = (column: readonly number[], order: readonly number[]) =>
  column.every((car, i) => i === 0 || order.indexOf(column[i - 1] as number) < order.indexOf(car));

test("weighted search samples only available positive operations and preserves priority random consumption", () => {
  const option = (op: OperationKey, score: number): ScoredOperation => ({
    op,
    score,
    k: 1,
    moves: [{ op, key: op, target: op, apply: (arr) => arr }],
  });
  const all = [option("O1", 3), option("O2", 2), option("O3", 2), option("O4", 0)];
  const rng = new SplitMix64(7n);
  expect(SEARCH_STRATEGIES.get("priority").select(all, OP_MIX, rng)?.op).toBe("O1");
  expect(rng.next()).toBe(new SplitMix64(7n).next());

  const actual = new SplitMix64(7n);
  const reference = new SplitMix64(7n);
  for (let i = 0; i < 32; i++) {
    const ticket = reference.below(7);
    const expected = ticket < 3 ? "O1" : ticket < 5 ? "O2" : "O3";
    expect(SEARCH_STRATEGIES.get("weighted").select(all, OP_MIX, actual)?.op).toBe(expected);
  }
  expect(SEARCH_STRATEGIES.get("weighted").select([option("O2", 2), option("O4", 0)], OP_MIX, rng)?.op).toBe("O2");
  expect(SEARCH_STRATEGIES.get("weighted").select([option("O1", -3), option("O4", 0)], OP_MIX, rng)?.op).toBe("O4");
  expect(SEARCH_STRATEGIES.get("weighted").select([], OP_MIX, rng)).toBeNull();
});

describe("operations keep every column a subsequence of S", () => {
  const cars: CarSpec[] = "aabbccdd".split("").map((color, i) => ({ color, seats: 1 + (i % 2) }));
  const arr = new Arrangement(
    cars,
    [
      [0, 2, 4, 6],
      [1, 3, 5, 7],
    ],
    [0, 1, 2, 3, 4, 5, 6, 7],
  );
  const ctx: OpContext = {
    occlusion: new Map([
      ["a", 0],
      ["b", 100],
      ["c", 600],
      ["d", 300],
    ]),
    deepest: new Map([
      ["a", 1],
      ["b", 2],
      ["c", 3],
      ["d", 4],
    ]),
    columns: 2,
  };

  test("O1 moves the most occluded car forward k places and before the first car it jumps in S", () => {
    const [first] = candidates("O1", arr, ctx, 1);
    expect(first?.target).toBe("0-2"); // car 4 (colour c) in column 0, position 2
    const next = (first as NonNullable<typeof first>).apply(arr, 2);
    expect(next.cols[0]).toEqual([4, 0, 2, 6]);
    expect(next.order).toEqual([4, 0, 1, 2, 3, 5, 6, 7]);
    for (const column of next.cols) expect(isSubsequence(column, next.order)).toBe(true);
    expect(arr.cols[0]).toEqual([0, 2, 4, 6]);
  });

  test("O2 moves the later of two same-colour cars to another column and leaves S unchanged", () => {
    const same = new Arrangement(
      cars,
      [
        [0, 1, 2],
        [3, 4, 5, 6, 7],
      ],
      [0, 3, 1, 4, 2, 5, 6, 7],
    );
    const moves = candidates("O2", same, ctx, 1);
    expect(moves.length).toBeGreaterThan(0);
    const next = (moves[0] as (typeof moves)[number]).apply(same, 1);
    expect(next.order).toEqual(same.order);
    expect(next.cols.flat().sort()).toEqual(same.cols.flat().sort());
    for (const column of next.cols) expect(isSubsequence(column, next.order)).toBe(true);
    expect(candidates("O2", same, ctx, 0)).toEqual([]);
  });

  test("O3 pulls an occluded car into another column's window k·K steps earlier; O4 swaps neighbours in both", () => {
    const decoys = candidates("O3", arr, ctx, 1);
    // The most occluded colour is c; its two-seat car 5 (column 1, position 2) comes first and moves to column 0,
    // right after car 2 (the last car of column 0 dispatched before step 5 − 1·K = 3).
    expect(decoys[0]?.target).toBe("1-2");
    const next = (decoys[0] as (typeof decoys)[number]).apply(arr, 1);
    expect(next.cols).toEqual([
      [0, 2, 5, 4, 6],
      [1, 3, 7],
    ]);
    expect(next.order).toEqual([0, 1, 2, 5, 3, 4, 6, 7]);
    for (const column of next.cols) expect(isSubsequence(column, next.order)).toBe(true);
    const swaps = candidates("O4", arr, ctx, 1);
    const swapped = (swaps[0] as (typeof swaps)[number]).apply(arr, 1);
    for (const column of swapped.cols) expect(isSubsequence(column, swapped.order)).toBe(true);
    expect(swapped.witness()).toHaveLength(8);
  });

  test("an arrangement is rebuilt from columns and a witness, and back", () => {
    const columns = arr.columns() as CarSpec[][];
    const again = Arrangement.of(columns, arr.witness());
    expect(again.columns()).toEqual(columns);
    expect(again.witness()).toEqual(arr.witness());
    expect(() => Arrangement.of(columns, [0, 0, 0, 0, 0])).toThrow();
  });
});

const setup = (size: "s17x18" | "s24x28" | "s30x32", spec: SpecInput, root: bigint) => {
  const resolved = resolveSpec(spec, size, DIFFICULTY_MODELS);
  const grid = presetGrid(size);
  const fleet = deriveFleet(beadCounts(grid.rows), resolved.seatCap);
  return {
    grid,
    fleet,
    spec: resolved,
    model: l2,
    target: drawTarget(resolved.difficulty, root),
    layout: LAYOUTS.get(DEFAULT_LAYOUT),
    search: SEARCH_STRATEGIES.get(DEFAULT_SEARCH),
    candidate: STREAMS.candidate(root, 0),
  };
};

const built = (r: ReturnType<typeof harden>): HardenBuilt => {
  if (r.status !== "BUILT") throw new Error(`${r.status}: ${r.detail}`);
  return r;
};

const boardOf = (input: ReturnType<typeof setup>, columns: readonly (readonly CarSpec[])[]) =>
  Board.of({ width: input.grid.width, height: input.grid.height, rows: input.grid.rows, columns });

/** 用同一子流在交出的关上重跑 L2 第 from..from+count−1 局。 */
function replayGames(
  input: ReturnType<typeof setup>,
  columns: readonly (readonly CarSpec[])[],
  from: number,
  count: number,
) {
  const core = coreFor(boardOf(input, columns));
  const seeds = gameSeeds(input.candidate, "play", from + count);
  return new Player(core, new PolicyCache(L2_MODEL, meanSeatsOf(core))).play(seeds, from, count);
}

const bits = (s: string) => Uint8Array.from(s.split("").map(Number));

describe("noise control (B2-0007 §6)", () => {
  test("paired comparison: Δ̂ = mean(y − x), SE from the sample sd; significant ⇔ |Δ̂| > z·SE (SE = 0: Δ̂ ≠ 0)", () => {
    const x = bits("11111111");
    expect(paired(x, x, 8)).toEqual({ delta: 0, se: 0, significant: false });
    expect(paired(x, bits("01111111"), 8).delta).toBe(-1 / 8);
    expect(paired(x, bits("00000000"), 8)).toEqual({ delta: -1, se: 0, significant: true });
    // Two of eight games flip: Δ̂ = −0.25, sd = √(2·0.75² + 6·0.25²) / √7 ≈ 0.463, SE ≈ 0.164 → |Δ̂| < 2·SE.
    const two = paired(x, bits("00111111"), 8);
    expect(two.delta).toBe(-0.25);
    expect(two.se).toBeCloseTo(0.16366, 4);
    expect(two.significant).toBe(false);
    expect(significantlyHard(0.5, 64, 0.8, 0.05)).toBe(true);
    expect(significantlyHard(0.7, 64, 0.8, 0.05)).toBe(false);
  });

  test("retract when worse and significant; retract when the loss is equal but p̂ moved significantly; else accept", () => {
    const spec = { tolerance: 0.05, scale: 0.1 };
    const ones = new Uint8Array(64).fill(1);
    const half = Uint8Array.from({ length: 64 }, (_, g) => g % 2);
    const most = Uint8Array.from({ length: 64 }, (_, g) => (g % 8 === 0 ? 0 : 1));
    // Target 0.9: 1.0 → 0.5 is significantly worse.
    expect(judgeMove(ones, half, 0.9, spec, 2)).toBe("LOSS_UP");
    // Target 0.5: 1.0 → 0.5 is a significant improvement.
    expect(judgeMove(ones, half, 0.5, spec, 2)).toBe("ACCEPT");
    // Target 0.9 with ε = 0.2: both 1.0 and 0.875 are within tolerance (loss 0 each), yet p̂ moved significantly.
    expect(judgeMove(ones, most, 0.9, { tolerance: 0.2, scale: 0.1 }, 2)).toBe("CROSSED");
    // Not significant → accept even if the estimate is a little worse (lateral move, costs patience).
    expect(
      judgeMove(
        ones,
        Uint8Array.from({ length: 64 }, (_, g) => (g === 0 ? 0 : 1)),
        0.9,
        spec,
        2,
      ),
    ).toBe("ACCEPT");
    // The anchor rule: only a significant decrease of L resets patience.
    const oneOff = Uint8Array.from({ length: 64 }, (_, g) => (g === 0 ? 0 : 1));
    expect(improvesOn(ones, half, 0.5, spec, 2)).toBe(true);
    expect(improvesOn(ones, oneOff, 0.5, spec, 2)).toBe(false);
  });

  test("sequential 32 / 64 games and fixed 64 disagree only near the significance boundary", () => {
    const spec = { tolerance: 0.05, scale: 0.1 };
    let pairs = 0;
    let disagree = 0;
    const rng = new Mulberry32(17);
    for (let trial = 0; trial < 3000; trial++) {
      const pa = 0.2 + 0.6 * (rng.next() / 2 ** 32);
      const pb = pa + 0.3 * (rng.next() / 2 ** 32 - 0.5);
      // Coupled games (common random numbers): the same uniform decides both.
      const x = new Uint8Array(64);
      const y = new Uint8Array(64);
      for (let g = 0; g < 64; g++) {
        const u = rng.next() / 2 ** 32;
        x[g] = u < pa ? 1 : 0;
        y[g] = u < pb ? 1 : 0;
      }
      const fixed = judgeMove(x, y, 0.6, spec, 2);
      const early = paired(x, y, 32).significant;
      const sequential = early ? judgeMove(x.subarray(0, 32), y.subarray(0, 32), 0.6, spec, 2) : fixed;
      pairs++;
      // They can only differ when 32 games are already significant but 64 games say otherwise.
      if (sequential !== fixed) {
        disagree++;
        expect(early).toBe(true);
      }
    }
    expect(pairs).toBe(3000);
    expect(disagree / pairs).toBeLessThan(0.1);
  });

  test("best state: smaller reliable loss wins; equal loss → more games; still equal → the first one stays", () => {
    expect(betterState({ loss: 1, games: 64 }, null)).toBe(true);
    expect(betterState({ loss: 0.5, games: 64 }, { loss: 1, games: 192 })).toBe(true);
    expect(betterState({ loss: 1, games: 192 }, { loss: 1, games: 64 })).toBe(true);
    expect(betterState({ loss: 1, games: 64 }, { loss: 1, games: 64 })).toBe(false);
    expect(betterState({ loss: 1, games: 64 }, { loss: 1, games: 192 })).toBe(false);
  });
});

describe("harden", () => {
  test("a hardened candidate is winnable, keeps its fleet, and its quick L2 estimate replays on the common streams", () => {
    const input = setup("s24x28", specPreset("regular"), 7n);
    const r = built(harden({ ...input, limits: { evaluations: 5 } }));
    expect(replay(coreFor(boardOf(input, r.columns)), r.witness).won).toBe(true);
    expect(
      r.columns
        .flat()
        .map((c) => `${c.color}${c.seats}`)
        .sort(),
    ).toEqual(input.fleet.map((c) => `${c.color}${c.seats}`).sort());
    // The delivered level's quick estimate is games 0..63 of the common streams (no early loss: slack ≥ 1).
    const again = replayGames(input, r.columns, 0, r.quick.games);
    expect(again.wins).toBe(r.quick.wins);
    const loss = lossOf((r.extra ?? r.quick).wins / (r.extra ?? r.quick).games, input.target, l2);
    expect(r.loss).toEqual(loss);
    expect(r.evaluations).toBeLessThanOrEqual(40);
    expect(r.trace).toHaveLength(r.evaluations);
    const retracted = r.trace.filter((s) => !s.accepted && s.op !== "BASE").length;
    expect(Object.values(r.retractions).reduce((s, x) => s + x, 0)).toBe(retracted);
    expect(r.constraints).toEqual({ ok: true, violations: [] });
    expect(r.cache.misses).toBeGreaterThan(0);
    expect(r.cache.misses).toBeLessThan(r.cache.visits);
    // The dock slack (regular: 1) holds for the delivered level.
    const docks = dockPressure(boardOf(input, r.columns), 1_000_000);
    expect(docks).toMatchObject({ status: "KNOWN" });
    if (docks.status === "KNOWN") expect(docks.docks).toBeLessThanOrEqual(DOCKS - 1);
  });

  test("the same input gives byte-identical output", () => {
    const input = setup("s24x28", specPreset("regular"), 3n);
    const a = harden({ ...input, limits: { evaluations: 3 } });
    const b = harden({ ...input, limits: { evaluations: 3 } });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  test("reaching the target point: the extra test uses only the fresh games 64..255, and reaching stops at once", () => {
    // 17×18 is the intro size: the base level wins every game, so target 0.95 is reached by the base itself.
    const input = setup("s17x18", specPreset("easy"), 1n);
    const r = built(harden(input));
    expect(r.reached).toBe(true);
    expect(r.loss.loss).toBe(0);
    expect(r.evaluations).toBe(1);
    expect(r.startEnds).toEqual(["REACHED"]);
    expect(r.extraTests).toBe(1);
    expect(r.extra?.games).toBe(192);
    expect(r.extra?.wins).toBe(replayGames(input, r.columns, 64, 192).wins);
    expect(r.trace.map((s) => s.op)).toEqual(["BASE"]);
  });

  test("significantly too hard ends the start and the next start begins; the best state is handed over", () => {
    // Target 0.99 with no tolerance: the base wins every game (slightly too easy); a few hardening steps overshoot.
    const input = setup("s24x28", specPreset("regular"), 5n);
    const strict = { ...input, model: { ...l2, tolerance: 0 }, target: 0.99 };
    const r = built(harden({ ...strict, limits: { evaluations: 8 } }));
    const first = r.startEnds.indexOf("HARD");
    expect(first).toBeGreaterThanOrEqual(0);
    expect(r.starts).toBeGreaterThan(first + 1);
    expect(r.trace.some((s) => s.op === "BASE" && s.start === first + 1)).toBe(true);
    // The delivered level is the best accepted state of all starts.
    const accepted = r.trace.filter((s) => s.accepted).map((s) => s.loss as number);
    expect(r.loss.loss).toBe(Math.min(...accepted));
  });

  test("blind_max and dock_slack_min are hard constraints along the witness", () => {
    const strict: SpecInput = {
      ...specPreset("hard"),
      structure: { ...specPreset("hard").structure, blind_max: 0, dock_slack_min: 2 },
    };
    const input = setup("s24x28", strict, 7n);
    const r = built(harden({ ...input, limits: { evaluations: 4 } }));
    const board = boardOf(input, r.columns);
    if (r.constraints.ok) {
      expect(blindAlong(coreFor(board), r.witness)).toBe(0);
      const docks = dockPressure(board, 1_000_000);
      expect(docks.status === "KNOWN" && docks.docks).toBeLessThanOrEqual(DOCKS - 2);
    } else expect(r.trace.filter((t) => t.accepted && t.op !== "BASE")).toEqual([]);
    expect(r.dockChecks.replayed + r.dockChecks.solved + r.dockChecks.infeasible).toBeGreaterThan(0);
  });

  test("early loss with dock slack 0 (D* = 5) leaves every game unchanged", () => {
    const input = setup("s24x28", specPreset("hard"), 11n);
    const on = built(harden({ ...input, limits: { evaluations: 4 } }));
    const off = built(harden({ ...input, limits: { evaluations: 4, earlyLoss: false } }));
    const { cache: _a, ...restOn } = on;
    const { cache: _b, ...restOff } = off;
    expect(JSON.stringify(restOn)).toBe(JSON.stringify(restOff));
  });

  test("base constraint check unknown: the candidate is handed over at once, naming the constraint and the budget", () => {
    // The 30×32 base needs two docks: under D* = 1 its witness does not win, and a zero budget cannot decide.
    const strict: SpecInput = {
      ...specPreset("regular"),
      structure: { ...specPreset("regular").structure, dock_slack_min: 4 },
    };
    const input = setup("s30x32", strict, 7n);
    const r = harden({ ...input, limits: { evaluations: 30, quickBudget: 0 } });
    expect(r).toEqual({
      status: "READINGS_UNKNOWN",
      detail: "第 0 个起点的基础关快测读数说不清：车位余量：D* = 1 的求解用完 0 节点预算仍未判出可解与否",
      evaluations: 1,
    });
  });

  test("a candidate whose base cannot be built is BASE_UNBUILDABLE (candidate level)", () => {
    const spec = resolveSpec(specPreset("regular"), "s17x18", DIFFICULTY_MODELS);
    const r = harden({
      grid: { width: 2, height: 1, rows: ["ab"] },
      fleet: deriveFleet({ a: 1, b: 1 }, 15),
      spec,
      model: l2,
      target: 0.95,
      layout: LAYOUTS.get(DEFAULT_LAYOUT),
      search: SEARCH_STRATEGIES.get(DEFAULT_SEARCH),
      candidate: 1n,
    });
    expect(r).toMatchObject({ status: "BASE_UNBUILDABLE", code: "BEAD_BUS2_BASE_UNBUILDABLE", evaluations: 1 });
  });
});

describe("compute task shell", () => {
  test("build and measure run the shared core on plain inputs", () => {
    const input = setup("s17x18", specPreset("regular"), 9n);
    const r = buildCandidate({
      grid: input.grid,
      fleet: input.fleet,
      spec: input.spec,
      model: l2.key,
      target: input.target,
      layout: input.layout.key,
      search: input.search.key,
      candidate_seed: input.candidate.toString(),
      limits: { ...hardenLimits(l2, "s17x18"), evaluations: 10 },
    });
    expect(r).toEqual(harden({ ...input, limits: { evaluations: 10 } }));
    const b = built(r);
    const m = measureCandidate({ grid: input.grid, columns: b.columns, witness: b.witness, seed: "5", model: l2.key });
    expect(m.deep).toBeNull();
    expect(m.precise).toMatchObject({ status: "SOLVED", readings: { l2: { games: 512 }, l1: { games: 512 } } });
    expect(() =>
      measureCandidate({ grid: input.grid, columns: b.columns, witness: [], seed: "5", model: l2.key }),
    ).toThrow(/does not win/);
  });

  test("the optional deep measure adds L3 and L3ᶠ on the deep sub-streams (not used by level making)", () => {
    const grid = { width: 3, height: 3, rows: ["abc", "cab", "bca"] };
    const columns = [
      [
        { color: "a", seats: 2 },
        { color: "b", seats: 1 },
        { color: "a", seats: 1 },
      ],
      [
        { color: "b", seats: 2 },
        { color: "c", seats: 2 },
      ],
      [{ color: "c", seats: 1 }],
    ];
    const solved = solve(coreFor(Board.of({ ...grid, columns })), { nodeBudget: 10_000 });
    if (solved.status !== "SOLVED") throw new Error(solved.status);
    const witness = [...solved.witness];
    const m = measureCandidate({ grid, columns, witness, seed: "5", model: l2.key, deep: true });
    expect(m.deep?.l3.perGame).toHaveLength(DEEP_DEFAULTS.games);
    expect(m.deep?.l3Full.perGame).toHaveLength(DEEP_DEFAULTS.games);
    expect(measureCandidate({ grid, columns, witness, seed: "5", model: l2.key, deep: true }).deep).toEqual(m.deep);
  });
});
