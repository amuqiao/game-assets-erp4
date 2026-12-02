// 带机制关的生成（B2-0002 §5，P2-11 至 P2-15）：出题约束判定（有效、出场、教学构成）在手写关上逐条成立；机制个数在
// 规格区间内、总数不超上限、同种子同结果；摆机制后见证照样赢、全部出题约束满足；加难每步按新 S 重算冰冻数字、隧道越界
// 即不可行、O1–O4 不动机制车也不改遮挡区间成员；带机制规格能出关且交出的关满足约束；冰冻教学缺单车颜色时直接报错。
import { describe, expect, test } from "vitest";
import {
  Arrangement,
  Board,
  beadCounts,
  buildBase,
  type CarSpec,
  candidates,
  coreFor,
  DEFAULT_LAYOUT,
  deriveFleet,
  drawCounts,
  drawTarget,
  Geometry,
  harden,
  type Intent,
  judgeMechanisms,
  l2,
  MECHANISM_KINDS,
  OPERATION_KEYS,
  type OpContext,
  placeMechanisms,
  replay,
  resolveSpec,
  Session,
  type SpecInput,
  SplitMix64,
  STREAMS,
  specPreset,
} from "../../src/shared/index.ts";
import { layout, level } from "./support/levels.ts";
import { presetGrid } from "./support/presets.ts";

const judge = (rows: readonly string[], columns: readonly (readonly string[])[], witness: readonly number[]) =>
  judgeMechanisms(Board.of(layout(level(rows, columns))), witness);

const ALTERNATE = [0, 1, 0, 1, 0, 1, 0, 1, 0, 1];

describe("mechanism rules on the witness (B2-0002 §5)", () => {
  test("freeze: the blocking window, a car behind it, two cars out before it shows up", () => {
    const row = ["aabbccddee"];
    const plain = ["a1", "b1", "c1", "d1", "e1"];
    // Column 1's d arrives when 6 cars are out and leaves as the 8th: f = 7 blocks one step.
    expect(judge(row, [plain, ["a1", "b1", "c1", "d1f7", "e1"]], ALTERNATE)).toMatchObject({
      issues: [],
      counts: { freeze: 1, pair: 0, mystery: 0, tunnel: 0 },
      teachOk: false,
    });
    expect(judge(row, [plain, ["a1", "b1", "c1", "d1f6", "e1"]], ALTERNATE).issues).toEqual([
      "第 2 列第 4 辆的冰冻封锁窗口为 0（须 1–3）",
    ]);
    expect(judge(row, [plain, ["a1", "b1", "c1", "d1", "e1f9"]], ALTERNATE).issues).toEqual([
      "第 2 列第 5 辆的冰冻后面没有车",
    ]);
    // Column 0's c is at position 1 after the very first dispatch: only one car was out.
    expect(judge(row, [["a1", "b1", "c1f4", "d1", "e1"], plain], ALTERNATE).issues).toEqual([
      "第 1 列第 3 辆的冰冻露出前全关只发出 1 辆车（至少 2 辆，双车不计）",
    ]);
  });

  test("mystery and pairs: not in the first two rows, pairs staggered; teaching needs a unique colour or a deducible car", () => {
    const row = ["aabbccddee"];
    const plain = ["a1", "b1", "c1", "d1", "e1"];
    expect(judge(row, [["a1", "b1?", "c1", "d1", "e1"], plain], ALTERNATE).issues).toEqual([
      "第 1 列第 2 辆的神秘车开局在前两排",
      "第 1 列第 2 辆的神秘车露出前全关只发出 0 辆车（至少 2 辆，双车不计）",
    ]);
    // Staggered pair: column 0's d with column 1's c; dispatched together from column 0.
    const staggered = judge(
      row,
      [
        ["a1", "b1", "c1", "d1px", "e1"],
        ["a1", "b1", "c1px", "d1", "e1"],
      ],
      [0, 1, 0, 1, 0, 0, 0, 1, 1],
    );
    expect(staggered).toMatchObject({ issues: [], counts: { pair: 1 }, teachOk: true });
    expect(
      judge(
        row,
        [
          ["a1", "b1", "c1", "d1px", "e1"],
          ["a1", "b1", "c1", "d1px", "e1"],
        ],
        [0, 1, 0, 1, 0, 1, 0, 0, 1],
      ).issues,
    ).toEqual(["第 1 列第 4 辆的双车与另一辆开局位置相同（须错开）"]);
    // Teaching freeze: e is the only e car.
    const unique = judge(
      ["aabbccddef"],
      [
        ["a1", "b1", "c1", "d1", "d1"],
        ["a1", "b1", "c1", "e1f7", "f1"],
      ],
      ALTERNATE,
    );
    expect(unique).toMatchObject({ issues: [], teachOk: true });
    // Teaching mystery: at its arrival every unseen car is its colour (here: none left unseen but itself).
    const late = judge(
      ["aabbccdeee"],
      [
        ["a1", "b1", "c1", "d1", "e1"],
        ["a1", "b1", "c1", "e1?", "e1"],
      ],
      ALTERNATE,
    );
    expect(late).toMatchObject({ issues: [], teachOk: true });
    const early = judge(row, [plain, ["a1", "b1", "c1?", "d1", "e1"]], ALTERNATE);
    expect(early).toMatchObject({ issues: [], teachOk: false });
  });

  test("tunnel: at the last covered moment at least two colours are still unlocked", () => {
    const ok = judge(
      ["aabbccddee"],
      [
        ["a1", "b1", "c1", "d1", "e1"],
        ["a1", "b1", "c1t2", "d1", "e1"],
      ],
      ALTERNATE,
    );
    expect(ok).toMatchObject({ issues: [], counts: { tunnel: 1 } });
    // Column 1 ends with two e cars; when its mask covers the last one, only e is left.
    const late = judge(
      ["aabbccddee"],
      [
        ["a1", "b1", "c1", "d1"],
        ["a1", "b1", "c1", "d1", "e1", "e1t1"],
      ],
      [0, 1, 0, 1, 0, 1, 0, 1, 1, 1],
    );
    expect(late.issues).toEqual(["第 2 列第 6 辆的隧道遮罩可见时只剩 1 种颜色未锁完（至少 2 种）"]);
  });

  test("a witness that does not win is the caller's bug", () => {
    expect(() =>
      judge(
        ["aabbccddee"],
        [
          ["a1", "b1", "c1", "d1", "e1"],
          ["a1", "b1", "c1", "d1f9", "e1"],
        ],
        ALTERNATE,
      ),
    ).toThrow();
  });
});

describe("mechanism counts (P2-15)", () => {
  test("each count stays in its interval, the total under the cap, and the same seed draws the same counts", () => {
    const intervals = { freeze: [0, 2], pair: [0, 1], mystery: [1, 2], tunnel: [0, 3] } as const;
    let zero = 0;
    for (let seed = 1n; seed <= 400n; seed++) {
      const n = drawCounts(intervals, 3, new SplitMix64(seed));
      for (const k of MECHANISM_KINDS) {
        expect(n[k]).toBeGreaterThanOrEqual(intervals[k][0]);
        expect(n[k]).toBeLessThanOrEqual(intervals[k][1]);
      }
      expect(MECHANISM_KINDS.reduce((s, k) => s + n[k], 0)).toBeLessThanOrEqual(3);
      expect(drawCounts(intervals, 3, new SplitMix64(seed))).toEqual(n);
      const free = drawCounts({ ...intervals, mystery: [0, 2] }, null, new SplitMix64(seed));
      if (MECHANISM_KINDS.every((k) => free[k] === 0)) zero++;
    }
    // Zero mechanisms is allowed when every lower bound is 0 (R51).
    expect(zero).toBeGreaterThan(0);
  });
});

/** 基础关的排布（排布策略 + 见证），与加难同一入口。 */
function baseOf(size: "s17x18" | "s24x28", spec: SpecInput, root: bigint, start: number) {
  const resolved = resolveSpec(spec, size);
  const grid = presetGrid(size);
  const fleet = deriveFleet(beadCounts(grid.rows), resolved.seatCap);
  const candidate = STREAMS.candidate(root, 0);
  const base = buildBase({ layout: DEFAULT_LAYOUT, grid, fleet, columns: resolved.columns, candidate, start });
  if (!base.ok) throw new Error(base.detail);
  const geometry = new Geometry(grid.width, grid.height, grid.rows);
  return { resolved, grid, fleet, candidate, geometry, arr: Arrangement.of(base.columns, base.witness) };
}

const MECHANISM_PRESETS = ["teach-freeze", "teach-mystery", "teach-tunnel", "teach-pair", "mixed", "mixed-hard"];

describe("placing mechanisms (P2-12)", () => {
  test("a placement keeps the witness winning and meets every rule; counts within the spec", () => {
    const placed: Record<string, number> = {};
    for (const key of MECHANISM_PRESETS)
      for (let root = 1n; root <= 6n; root++) {
        const { resolved, geometry, arr, candidate } = baseOf("s24x28", specPreset(key), root, 0);
        const r = placeMechanisms(arr, geometry, resolved, STREAMS.mech(candidate, 0));
        if (!r.ok) {
          expect(r.detail).toMatch(/只摆上 \d+ 个（下限 \d+）/);
          continue;
        }
        placed[key] = (placed[key] ?? 0) + 1;
        const columns = r.arr.columns() as CarSpec[][];
        const board = new Board(geometry, columns);
        const witness = r.arr.witness();
        expect(replay(coreFor(board), witness).won, `${key} ${root}`).toBe(true);
        const j = judgeMechanisms(board, witness);
        expect(j.issues, `${key} ${root}`).toEqual([]);
        expect(j.counts).toEqual(r.counts);
        for (const k of MECHANISM_KINDS) {
          expect(j.counts[k]).toBeGreaterThanOrEqual(resolved.mechanisms[k][0]);
          expect(j.counts[k]).toBeLessThanOrEqual(resolved.mechanisms[k][1]);
        }
        if (resolved.mechanismMax !== null)
          expect(MECHANISM_KINDS.reduce((s, k) => s + j.counts[k], 0)).toBeLessThanOrEqual(resolved.mechanismMax);
        if (resolved.mechanismUse === "teach") expect(j.teachOk, `${key} ${root}`).toBe(true);
        // Fleet unchanged: placing only adds mechanism fields.
        expect(columns.flat().map((c) => `${c.color}${c.seats}`)).toEqual(
          arr
            .columns()
            ?.flat()
            .map((c) => `${c.color}${c.seats}`),
        );
      }
    // The test grids have no single-car colour, so teaching freeze never places (harden reports TEACH_INFEASIBLE).
    expect(placed["teach-freeze"]).toBeUndefined();
    for (const key of ["teach-mystery", "teach-tunnel", "teach-pair", "mixed", "mixed-hard"])
      expect(placed[key] ?? 0, key).toBeGreaterThan(0);
  });
});

describe("hardening with mechanisms (P2-11)", () => {
  test("the freeze number follows the witness; a tunnel pushed out of range is infeasible", () => {
    // Column 0: a b c d e; the freeze on d (window 2) arrives after c.
    const cars: CarSpec[] = "abcdeabcde".split("").map((color) => ({ color, seats: 1 }));
    const cols = [
      [0, 1, 2, 3, 4],
      [5, 6, 7, 8, 9],
    ];
    const order = [0, 5, 1, 6, 2, 7, 8, 3, 9, 4];
    const mech = new Map<number, Intent>([[3, { kind: "freeze", w: 2 }]]);
    const arr = new Arrangement(cars, cols, order, mech);
    // Arrives when c (index 4 in S) is out: 5 dispatched; leaves as index 7: room 2 → f = 7.
    expect((arr.columns() as CarSpec[][])[0]?.[3]).toEqual({ color: "d", seats: 1, freeze: 7 });
    // Dispatch d one car after it arrives: room 1, so the window shrinks to 1.
    const late = new Arrangement(cars, cols, [0, 5, 1, 6, 2, 7, 3, 8, 9, 4], mech);
    expect((late.columns() as CarSpec[][])[0]?.[3]).toEqual({ color: "d", seats: 1, freeze: 6 });
    // Dispatch d the moment it arrives: no freeze f satisfies `f ≤ dispatched` and still blocks it, so infeasible.
    expect(new Arrangement(cars, cols, [0, 5, 1, 6, 2, 3, 7, 8, 9, 4], mech).columns()).toBeNull();
    // A tunnel of 3 on column 1's c (two cars behind it) fits; one car fewer behind it does not.
    const tunnel = new Map<number, Intent>([[7, { kind: "tunnel", t: 3 }]]);
    expect((new Arrangement(cars, cols, order, tunnel).columns() as CarSpec[][])[1]?.[2]).toMatchObject({ tunnel: 3 });
    const shorter = new Arrangement(
      cars,
      [
        [0, 1, 2, 3, 4, 9],
        [5, 6, 7, 8],
      ],
      order,
      tunnel,
    );
    expect(shorter.columns()).toBeNull();
  });

  test("O1–O4 never move a mechanism car", () => {
    const { arr, geometry, resolved, candidate } = baseOf("s24x28", specPreset("mixed-hard"), 3n, 0);
    const r = placeMechanisms(arr, geometry, resolved, STREAMS.mech(candidate, 0));
    if (!r.ok) throw new Error(r.detail);
    const ctx: OpContext = { occlusion: new Map(), deepest: new Map(), columns: resolved.columns };
    const fixed = [...r.arr.mech.keys()];
    expect(fixed.length).toBeGreaterThan(0);
    for (const op of OPERATION_KEYS)
      for (const move of candidates(op, r.arr, ctx, 2).slice(0, 40)) {
        const next = move.apply(r.arr, 2);
        for (const car of fixed) {
          expect(next.columnOf(car), `${move.key}`).toBe(r.arr.columnOf(car));
          // Position may shift when a car is inserted or removed in front of it, but its column never changes.
        }
      }
  });

  test("a mechanism spec builds a level that meets the mechanism rules, deterministically", () => {
    for (const key of ["mixed", "teach-tunnel"]) {
      const resolved = resolveSpec(specPreset(key), "s17x18");
      const grid = presetGrid("s17x18");
      const input = {
        grid,
        fleet: deriveFleet(beadCounts(grid.rows), resolved.seatCap),
        spec: resolved,
        model: l2,
        target: drawTarget(resolved.difficulty, 5n),
        layout: DEFAULT_LAYOUT,
        candidate: STREAMS.candidate(5n, 0),
        limits: { evaluations: 12 },
      };
      const r = harden(input);
      expect(r.status, key).toBe("BUILT");
      if (r.status !== "BUILT") continue;
      const board = Board.of({ width: grid.width, height: grid.height, rows: grid.rows, columns: r.columns });
      expect(replay(coreFor(board), r.witness).won).toBe(true);
      expect(r.constraints, key).toEqual({ ok: true, violations: [] });
      const j = judgeMechanisms(board, r.witness);
      expect(j.issues, key).toEqual([]);
      if (key === "teach-tunnel") expect(j.counts.tunnel).toBe(1);
      // 会话层按见证逐步点车（双车一步发两辆），同样获胜。
      const session = new Session({ artwork: grid, columns: r.columns, levelSeed: "1" });
      session.settleAll();
      for (const [step, col] of r.witness.entries()) {
        const front = session.frontCar(col);
        expect(front === null ? "empty" : session.tapCar(front), `${key} step ${step}`).toBe("dispatched");
        session.settleAll();
      }
      expect(session.isWin(), key).toBe(true);
      expect(harden(input)).toEqual(r);
    }
  });

  test("every hardened level replays its own witness, including after adopting a solver witness", () => {
    // 回归：24×28 上 mixed-hard 种子 2、5 曾在 8 次评估内交出见证被冰冻门槛拒绝的关（冰冻一到队首就发时重算出
    // f = 到达 + 1；采用求解器见证后按新 S 重算冰冻未再验）。
    const grid = presetGrid("s24x28");
    const resolved = resolveSpec(specPreset("mixed-hard"), "s24x28");
    for (const root of [2n, 5n]) {
      const key = `mixed-hard ${root}`;
      const r = harden({
        grid,
        fleet: deriveFleet(beadCounts(grid.rows), resolved.seatCap),
        spec: resolved,
        model: l2,
        target: drawTarget(resolved.difficulty, root),
        layout: DEFAULT_LAYOUT,
        candidate: STREAMS.candidate(root, 0),
        limits: { evaluations: 8 },
      });
      expect(r.status, key).toBe("BUILT");
      if (r.status !== "BUILT") continue;
      const board = Board.of({ width: grid.width, height: grid.height, rows: grid.rows, columns: r.columns });
      expect(replay(coreFor(board), r.witness).won, key).toBe(true);
      expect(judgeMechanisms(board, r.witness).issues, key).toEqual([]);
    }
  });

  test("teaching freeze without a single-car colour fails before any start", () => {
    const resolved = resolveSpec(specPreset("teach-freeze"), "s17x18");
    const grid = presetGrid("s17x18");
    // Split every single-car colour into two cars, so no colour has exactly one car.
    const fleet = deriveFleet(beadCounts(grid.rows), resolved.seatCap).flatMap((car, _, all) =>
      all.filter((c) => c.color === car.color).length === 1 && car.seats >= 2
        ? [
            { color: car.color, seats: 1 },
            { color: car.color, seats: car.seats - 1 },
          ]
        : [car],
    );
    const perColor = new Map<string, number>();
    for (const car of fleet) perColor.set(car.color, (perColor.get(car.color) ?? 0) + 1);
    expect([...perColor.values()]).not.toContain(1);
    const r = harden({
      grid,
      fleet,
      spec: resolved,
      model: l2,
      target: drawTarget(resolved.difficulty, 5n),
      layout: DEFAULT_LAYOUT,
      candidate: STREAMS.candidate(5n, 0),
    });
    expect(r).toMatchObject({ status: "BASE_UNBUILDABLE", code: "TEACH_INFEASIBLE", evaluations: 0 });
  });
});
