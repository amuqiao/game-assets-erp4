// 受控加难 O1–O4（B2-0007 §3–§6）：操作的修补保持「各列是 S 的子序列」；加难结果可解、车队不变、损失不高于基础关、
// 读数与损失可复算；到达目标点即停；盲发上限是硬约束；构造失败按候选报 BASE_UNBUILDABLE；同输入逐字节同输出。
import { describe, expect, test } from "vitest";
import { buildCandidate, measureCandidate } from "../../src/server/search/tasks.ts";
import {
  Arrangement,
  Board,
  beadCounts,
  blindAlong,
  buildBase,
  type CarSpec,
  candidates,
  coreFor,
  deriveFleet,
  drawTargets,
  greedyWin,
  type HardenBuilt,
  harden,
  lossOf,
  type OpContext,
  quickReadings,
  replay,
  resolveSpec,
  type SpecInput,
  STREAMS,
  specPreset,
} from "../../src/shared/index.ts";
import { presetGrid } from "./support/presets.ts";

const isSubsequence = (column: readonly number[], order: readonly number[]) =>
  column.every((car, i) => i === 0 || order.indexOf(column[i - 1] as number) < order.indexOf(car));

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
    const columns = arr.columns();
    const again = Arrangement.of(columns, arr.witness());
    expect(again.columns()).toEqual(columns);
    expect(again.witness()).toEqual(arr.witness());
    expect(() => Arrangement.of(columns, [0, 0, 0, 0, 0])).toThrow();
  });
});

const setup = (size: "s17x18" | "s24x28", spec: SpecInput, root: bigint) => {
  const resolved = resolveSpec(spec, size);
  const grid = presetGrid(size);
  const fleet = deriveFleet(beadCounts(grid.rows), resolved.seatCap);
  return { grid, fleet, spec: resolved, targets: drawTargets(resolved, root), candidate: STREAMS.candidate(root, 0) };
};

const built = (r: ReturnType<typeof harden>): HardenBuilt => {
  if (r.status !== "BUILT") throw new Error(`${r.status}: ${r.detail}`);
  return r;
};

describe("harden", () => {
  test("a hardened candidate is winnable, keeps its fleet, and its readings and loss recompute; loss ≤ base loss", () => {
    const input = setup("s24x28", specPreset("dock4"), 7n);
    const r = built(harden({ ...input, limits: { evaluations: 40 } }));
    const board = Board.of({
      width: input.grid.width,
      height: input.grid.height,
      rows: input.grid.rows,
      columns: r.columns,
    });
    expect(replay(coreFor(board), r.witness).won).toBe(true);
    expect(
      r.columns
        .flat()
        .map((c) => `${c.color}${c.seats}`)
        .sort(),
    ).toEqual(input.fleet.map((c) => `${c.color}${c.seats}`).sort());
    const quick = quickReadings(board, { witness: r.witness });
    expect(quick.status === "SOLVED" && quick.readings).toEqual(r.readings);
    const loss = lossOf(
      { dock_pressure: r.readings.dockPressure, critical: r.readings.critical },
      input.targets,
      input.spec,
      "quick",
      input.fleet.length,
    );
    expect(r.loss).toEqual(loss);
    expect(r.loss.loss).toBeLessThan(r.baseLoss);
    expect(r.evaluations).toBeLessThanOrEqual(40);
    expect(r.trace).toHaveLength(r.evaluations);
    const retracted = r.trace.filter((s) => !s.accepted && s.op !== "BASE").length;
    expect(Object.values(r.retractions).reduce((s, x) => s + x, 0)).toBe(retracted);
    expect(r.constraints).toEqual({ ok: true, violations: [] });
    // Accepted steps never raise the loss.
    let last = Number.POSITIVE_INFINITY;
    for (const s of r.trace) {
      if (s.op === "BASE") last = s.loss ?? last;
      else if (s.accepted) {
        expect(s.loss as number).toBeLessThanOrEqual(last);
        last = s.loss as number;
      }
    }
  });

  test("the same input gives byte-identical output", () => {
    const input = setup("s17x18", specPreset("dock3"), 3n);
    const a = harden({ ...input, limits: { evaluations: 30 } });
    const b = harden({ ...input, limits: { evaluations: 30 } });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  test("a target the base level already hits stops at once (reached), without hardening", () => {
    const input = setup("s17x18", specPreset("easy"), 1n);
    const base = buildBase({
      layout: input.spec.layout,
      grid: input.grid,
      fleet: input.fleet,
      columns: 3,
      candidate: input.candidate,
      start: 0,
    });
    if (!base.ok) throw new Error(base.detail);
    const board = Board.of({
      width: input.grid.width,
      height: input.grid.height,
      rows: input.grid.rows,
      columns: base.columns,
    });
    const q = quickReadings(board, { witness: base.witness });
    if (q.status !== "SOLVED") throw new Error(q.status);
    const targets = { dock_pressure: q.readings.dockPressure as number, critical: q.readings.critical as number };
    const r = built(harden({ ...input, targets }));
    expect(r.reached).toBe(true);
    expect(r.loss.loss).toBe(0);
    expect(r.evaluations).toBe(1);
    expect(r.trace.map((s) => s.op)).toEqual(["BASE"]);
  });

  test("blind_max is a hard constraint along the witness", () => {
    const strict: SpecInput = { ...specPreset("dock4"), structure: { ...specPreset("dock4").structure, blind_max: 0 } };
    const input = setup("s24x28", strict, 7n);
    const r = built(harden({ ...input, limits: { evaluations: 30 } }));
    const board = Board.of({
      width: input.grid.width,
      height: input.grid.height,
      rows: input.grid.rows,
      columns: r.columns,
    });
    expect(blindAlong(coreFor(board), r.witness)).toBe(0);
    expect(r.constraints.ok).toBe(true);
  });

  test("p_greedy_min is a hard constraint (R41): every accepted level keeps the visible-greedy win rate", () => {
    for (const minimum of [0.3, 0.9]) {
      const strict: SpecInput = {
        ...specPreset("dock4"),
        structure: { ...specPreset("dock4").structure, p_greedy_min: minimum },
      };
      const input = setup("s24x28", strict, 7n);
      const r = built(harden({ ...input, limits: { evaluations: 40 } }));
      const board = Board.of({ ...input.grid, columns: r.columns });
      const g = greedyWin(coreFor(board), 1_000_000);
      if (g.status !== "KNOWN") throw new Error("greedy unknown");
      if (r.constraints.ok) expect(g.value, `min ${minimum}`).toBeGreaterThanOrEqual(minimum);
      else {
        // Only a base that already breaks the minimum is handed over with the violation (never picked, B2-0010 §2).
        expect(g.value).toBeLessThan(minimum);
        expect(r.constraints.violations).toEqual([expect.stringMatching(/^可见贪心胜率 [\d.]+ < p_greedy_min /)]);
        expect(r.trace.filter((t) => t.accepted && t.op !== "BASE")).toEqual([]);
      }
    }
  });

  test("base readings unknown: the candidate is handed over at once, naming the reading and the budget", () => {
    const input = setup("s24x28", specPreset("dock3"), 7n);
    const r = harden({ ...input, limits: { evaluations: 30, quickBudget: 0 } });
    expect(r).toEqual({
      status: "READINGS_UNKNOWN",
      // The base witness wins with one dock, so dock pressure is known; the line's branches are not.
      detail:
        "第 0 个起点的基础关快档读数说不清：关键步数、安全占比：首选获胜线第 1 步有分支用完 0 节点预算仍未判出胜负",
      evaluations: 1,
    });
  });

  test("a candidate whose base cannot be built is BASE_UNBUILDABLE (candidate level)", () => {
    const spec = resolveSpec(specPreset("dock3"), "s17x18");
    const r = harden({
      grid: { width: 2, height: 1, rows: ["ab"] },
      fleet: deriveFleet({ a: 1, b: 1 }, 15),
      spec,
      targets: { dock_pressure: 3 },
      candidate: 1n,
    });
    expect(r).toMatchObject({ status: "BASE_UNBUILDABLE", code: "BEAD_BUS2_BASE_UNBUILDABLE", evaluations: 1 });
  });
});

describe("compute task shell", () => {
  test("build and measure run the shared core on plain inputs", () => {
    const input = setup("s17x18", specPreset("dock3"), 9n);
    const r = buildCandidate({
      grid: input.grid,
      fleet: input.fleet,
      spec: input.spec,
      targets: input.targets,
      candidate_seed: input.candidate.toString(),
      limits: { evaluations: 10 },
    });
    expect(r).toEqual(harden({ ...input, limits: { evaluations: 10 } }));
    const b = built(r);
    const m = measureCandidate({ grid: input.grid, columns: b.columns, witness: b.witness, seed: "5" });
    expect(m.status).toBe("SOLVED");
    if (m.status === "SOLVED") expect(m.readings.dockPressure).toBe(b.readings.dockPressure);
    expect(() => measureCandidate({ grid: input.grid, columns: b.columns, witness: [], seed: "5" })).toThrow(
      /does not win/,
    );
  });
});
