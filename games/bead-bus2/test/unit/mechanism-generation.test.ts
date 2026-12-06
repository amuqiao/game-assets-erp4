// 带机制关的生成（B2-0002 §5，P2-11 至 P2-15，R51）：出题约束判定（有效、出场、教学构成）在手写关上逐条成立；机制个数
// 由密度换算名额、按权重分给各机制（一个名额一个机制，双车一对算一个）、同种子同结果，摆不足直接少放；摆机制后见证照样赢、全部出题约束满足；加难每步按新 S 重算冰冻数字、隧道越界
// 即不可行、O1–O4 不动机制车也不改遮挡区间成员；带机制规格能出关且交出的关满足约束；冰冻教学缺单车颜色时直接报错。
import { describe, expect, test } from "vitest";
import {
  DEFAULT_LAYOUT,
  DEFAULT_SEARCH,
  DIFFICULTY_MODELS,
  LAYOUTS,
  SEARCH_STRATEGIES,
} from "../../src/server/registries.ts";
import {
  Arrangement,
  Board,
  beadCounts,
  buildBase,
  type CarSpec,
  candidates,
  coreFor,
  deriveFleet,
  drawCounts,
  drawTarget,
  Geometry,
  harden,
  type Intent,
  judgeMechanisms,
  l2,
  MECHANISM_KINDS,
  type MechanismCounts,
  type MechanismOverlay,
  OPERATION_KEYS,
  type OpContext,
  overlaySpec,
  placeMechanisms,
  replay,
  resolveSpec,
  Session,
  type SpecInput,
  SplitMix64,
  STREAMS,
  slotRange,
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

const ALL_ONE = { freeze: 1, pair: 1, mystery: 1, tunnel: 1 } as const;
/** 名额：一个机制一个，双车一对算一个（与 `mech_total` 同口径）。 */
const slotsUsed = (n: MechanismCounts) => n.freeze + n.mystery + n.tunnel + n.pair;

describe("mechanism counts (R51)", () => {
  test("density converts to a slot range by rounding lo·C and hi·C (C = cars in the fleet)", () => {
    expect(slotRange([0.1, 0.2], 30)).toEqual([3, 6]);
    expect(slotRange([0.25, 0.5], 10)).toEqual([3, 5]);
    expect(slotRange([0, 0], 52)).toEqual([0, 0]);
    expect(slotRange([0.05, 0.1], 4)).toEqual([0, 0]);
  });

  test("slots drawn stay within the range; a point range uses exactly its slots; same seed, same counts", () => {
    const cars = 40;
    for (let seed = 1n; seed <= 300n; seed++) {
      const n = drawCounts([0.1, 0.2], ALL_ONE, cars, new SplitMix64(seed));
      const [a, b] = slotRange([0.1, 0.2], cars);
      expect(slotsUsed(n)).toBeGreaterThanOrEqual(a);
      expect(slotsUsed(n)).toBeLessThanOrEqual(b);
      expect(drawCounts([0.1, 0.2], ALL_ONE, cars, new SplitMix64(seed))).toEqual(n);
      expect(slotsUsed(drawCounts([0.15, 0.15], ALL_ONE, cars, new SplitMix64(seed)))).toBe(6);
    }
  });

  test("weights steer the split: zero excludes a kind, a single positive weight takes everything, all kinds show up", () => {
    const seen = new Set<string>();
    for (let seed = 1n; seed <= 300n; seed++) {
      const n = drawCounts([0.1, 0.2], { freeze: 0, pair: 3, mystery: 1, tunnel: 0 }, 40, new SplitMix64(seed));
      expect([n.freeze, n.tunnel]).toEqual([0, 0]);
      const all = drawCounts([0.1, 0.2], ALL_ONE, 40, new SplitMix64(seed));
      for (const k of MECHANISM_KINDS) if (all[k] > 0) seen.add(k);
      const only = drawCounts([0.15, 0.15], { freeze: 0, pair: 0, mystery: 0, tunnel: 5 }, 40, new SplitMix64(seed));
      expect(only).toEqual({ freeze: 0, pair: 0, mystery: 0, tunnel: 6 });
    }
    expect([...seen].sort()).toEqual([...MECHANISM_KINDS].sort());
  });

  test("a pair takes one slot like any other kind: three slots of pairs only are three pairs", () => {
    // 20 cars at 0.15 = 3 slots, pair only: three pairs.
    for (let seed = 1n; seed <= 50n; seed++)
      expect(drawCounts([0.15, 0.15], { freeze: 0, pair: 1, mystery: 0, tunnel: 0 }, 20, new SplitMix64(seed))).toEqual(
        { freeze: 0, pair: 3, mystery: 0, tunnel: 0 },
      );
    // However heavily pairs are weighted, the drawn count equals the slots.
    for (let seed = 1n; seed <= 200n; seed++)
      expect(slotsUsed(drawCounts([0.1, 0.1], { ...ALL_ONE, pair: 6 }, 30, new SplitMix64(seed)))).toBe(3);
  });

  test("no slots, no mechanisms: zero is allowed and left to the seed (no floor)", () => {
    let zero = 0;
    let some = 0;
    for (let seed = 1n; seed <= 200n; seed++) {
      const n = drawCounts([0, 0.1], ALL_ONE, 20, new SplitMix64(seed));
      if (slotsUsed(n) === 0) zero++;
      else some++;
    }
    expect(zero).toBeGreaterThan(0);
    expect(some).toBeGreaterThan(0);
    expect(slotsUsed(drawCounts([0, 0], ALL_ONE, 40, new SplitMix64(9n)))).toBe(0);
  });
});

/** 基础关的排布（排布策略 + 见证），与加难同一入口。 */
function baseOf(size: "s17x18" | "s24x28", spec: SpecInput, root: bigint, start: number) {
  const resolved = resolveSpec(spec, size, DIFFICULTY_MODELS);
  const grid = presetGrid(size);
  const fleet = deriveFleet(beadCounts(grid.rows), resolved.seatCap);
  const candidate = STREAMS.candidate(root, 0);
  const base = buildBase({
    layout: LAYOUTS.get(DEFAULT_LAYOUT),
    grid,
    fleet,
    columns: resolved.columns,
    candidate,
    start,
  });
  if (!base.ok) throw new Error(base.detail);
  const geometry = new Geometry(grid.width, grid.height, grid.rows);
  return { resolved, grid, fleet, candidate, geometry, arr: Arrangement.of(base.columns, base.witness) };
}

/** 难度预设叠加一档（与出关的叠加同一函数）。 */
function overlaid(key: string, level: MechanismOverlay): SpecInput {
  const r = overlaySpec(specPreset(key), level);
  if (!r.ok) throw new Error(r.problems.map((p) => p.message).join("；"));
  return r.spec;
}

/** 内联的密度规格（不带 by_size，各尺寸都按密度放）。 */
const densitySpec = (density: readonly [number, number], weights?: Record<string, number>): SpecInput => {
  const regular = specPreset("regular");
  return {
    ...regular,
    key: "density",
    by_size: {},
    structure: { ...regular.structure, mechanisms: { density, ...(weights === undefined ? {} : { weights }) } },
  };
};

const TEACH_PRESETS = ["teach-freeze", "teach-mystery", "teach-tunnel", "teach-pair"];
const DENSITY_SPECS: readonly (readonly [string, SpecInput])[] = [
  ["hard+heavy", overlaid("hard", "heavy")],
  ["regular+light", overlaid("regular", "light")],
  ["regular+medium", overlaid("regular", "medium")],
  ["easy+heavy", overlaid("easy", "heavy")],
  ["wide", densitySpec([0.2, 0.3])],
];

describe("placing mechanisms (P2-12, R51)", () => {
  test("a placement keeps the witness winning and meets every rule; the slots stay within the range", () => {
    const placed: Record<string, number> = {};
    const specs: readonly (readonly [string, SpecInput])[] = [
      ...TEACH_PRESETS.map((key) => [key, specPreset(key)] as const),
      ...DENSITY_SPECS,
    ];
    for (const [key, spec] of specs)
      for (let root = 1n; root <= 6n; root++) {
        const { resolved, geometry, arr, candidate } = baseOf("s24x28", spec, root, 0);
        const r = placeMechanisms(arr, geometry, resolved, STREAMS.mech(candidate, 0));
        if (!r.ok) {
          expect(r.detail, `${key} ${root}`).toMatch(/一个都没摆上/);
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
        const request = resolved.mechanisms;
        if (request === null) throw new Error("spec without mechanisms");
        if ("teach" in request) {
          expect(j.teachOk, `${key} ${root}`).toBe(true);
          expect(j.counts[request.teach]).toBe(1);
        } else {
          // Placing can only fall short of the drawn slots, never exceed the range's top.
          expect(slotsUsed(j.counts), `${key} ${root}`).toBeLessThanOrEqual(
            slotRange(request.density, arr.cars.length)[1],
          );
          for (const k of MECHANISM_KINDS) if (request.weights[k] === 0) expect(j.counts[k]).toBe(0);
        }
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
    for (const [key] of specs.filter(([k]) => k !== "teach-freeze")) expect(placed[key] ?? 0, key).toBeGreaterThan(0);
  });

  test("the same seed places the same mechanisms; teaching places exactly one without drawing counts", () => {
    const { resolved, geometry, arr, candidate } = baseOf("s24x28", overlaid("hard", "heavy"), 3n, 0);
    const a = placeMechanisms(arr, geometry, resolved, STREAMS.mech(candidate, 0));
    const b = placeMechanisms(arr, geometry, resolved, STREAMS.mech(candidate, 0));
    expect(a).toEqual(b);
    const teach = baseOf("s24x28", specPreset("teach-tunnel"), 3n, 0);
    const t = placeMechanisms(teach.arr, teach.geometry, teach.resolved, STREAMS.mech(teach.candidate, 0));
    if (!t.ok) throw new Error(t.detail);
    expect(t.counts).toEqual({ freeze: 0, pair: 0, mystery: 0, tunnel: 1 });
  });

  test("a kind that cannot fill its quota is placed short: fewer, never swapped for another kind, the start kept", () => {
    // A tunnel needs its own column (at most one per column), so a quota of a third of the fleet cannot be met.
    const weights = { freeze: 0, pair: 0, mystery: 0, tunnel: 1 };
    const spec = densitySpec([0.3, 0.3], weights);
    let short = 0;
    for (let root = 1n; root <= 8n; root++) {
      const { resolved, geometry, arr, candidate } = baseOf("s24x28", spec, root, 0);
      const want = drawCounts([0.3, 0.3], weights, arr.cars.length, STREAMS.mech(candidate, 0));
      const r = placeMechanisms(arr, geometry, resolved, STREAMS.mech(candidate, 0));
      if (!r.ok) throw new Error(`${root}: ${r.detail}`);
      expect([r.counts.freeze, r.counts.pair, r.counts.mystery]).toEqual([0, 0, 0]);
      expect(r.counts.tunnel).toBeGreaterThan(0);
      expect(r.counts.tunnel).toBeLessThanOrEqual(want.tunnel);
      if (r.counts.tunnel < want.tunnel) short++;
    }
    expect(short).toBeGreaterThan(0);
  });

  test("slots drawn but nothing placed is MECHANISM_SHORT material; no slots drawn is a placement with no mechanisms", () => {
    // Teaching freeze on a fleet without a single-car colour: one slot, no place for it.
    const t = baseOf("s24x28", specPreset("teach-freeze"), 1n, 0);
    const none = placeMechanisms(t.arr, t.geometry, t.resolved, STREAMS.mech(t.candidate, 0));
    expect(none).toEqual({ ok: false, detail: "分到 冰冻 1 个，一个都没摆上" });
    // A density that rounds to no slots: nothing to place, nothing missing.
    const d = baseOf("s24x28", densitySpec([0, 0]), 1n, 0);
    const empty = placeMechanisms(d.arr, d.geometry, d.resolved, STREAMS.mech(d.candidate, 0));
    if (!empty.ok) throw new Error(empty.detail);
    expect(empty.counts).toEqual({ freeze: 0, pair: 0, mystery: 0, tunnel: 0 });
    expect(empty.arr.mech.size).toBe(0);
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
    const { arr, geometry, resolved, candidate } = baseOf("s24x28", overlaid("hard", "heavy"), 3n, 0);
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
    for (const [key, spec] of [
      ["density", densitySpec([0.2, 0.3])],
      ["teach-tunnel", specPreset("teach-tunnel")],
    ] as const) {
      const resolved = resolveSpec(spec, "s17x18", DIFFICULTY_MODELS);
      const grid = presetGrid("s17x18");
      const input = {
        grid,
        fleet: deriveFleet(beadCounts(grid.rows), resolved.seatCap),
        spec: resolved,
        model: l2,
        target: drawTarget(resolved.difficulty, 5n),
        layout: LAYOUTS.get(DEFAULT_LAYOUT),
        search: SEARCH_STRATEGIES.get(DEFAULT_SEARCH),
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
    // 回归：24×28 上带重机制的难规格（旧的带机制难规格的同类，现为 `hard` 叠加 `heavy`）种子 2、5 曾在 8 次评估内交出
    // 见证被冰冻门槛拒绝的关（冰冻一到队首就发时重算出 f = 到达 + 1；采用求解器见证后按新 S 重算冰冻未再验）。
    const grid = presetGrid("s24x28");
    const resolved = resolveSpec(overlaid("hard", "heavy"), "s24x28", DIFFICULTY_MODELS);
    for (const root of [2n, 5n]) {
      const key = `hard+heavy ${root}`;
      const r = harden({
        grid,
        fleet: deriveFleet(beadCounts(grid.rows), resolved.seatCap),
        spec: resolved,
        model: l2,
        target: drawTarget(resolved.difficulty, root),
        layout: LAYOUTS.get(DEFAULT_LAYOUT),
        search: SEARCH_STRATEGIES.get(DEFAULT_SEARCH),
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
    const resolved = resolveSpec(specPreset("teach-freeze"), "s17x18", DIFFICULTY_MODELS);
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
      layout: LAYOUTS.get(DEFAULT_LAYOUT),
      search: SEARCH_STRATEGIES.get(DEFAULT_SEARCH),
      candidate: STREAMS.candidate(5n, 0),
    });
    expect(r).toMatchObject({ status: "BASE_UNBUILDABLE", code: "TEACH_INFEASIBLE", evaluations: 0 });
  });
});
