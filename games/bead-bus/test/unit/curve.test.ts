// The test difficulty curve and its allocator (ADR-0026 §4, ADR-0030): the k-th level wants the k-th row; the table
// the generator reads and the platform curve say the same thing.
import {
  type AllocationCandidate,
  type AllocationInput,
  allocationSelectors,
  curveRowAt,
  EMPTY_REASONS,
  meetsRow,
  rangeMisses,
} from "@erp4/sdk";
import { expect, test } from "vitest";
import { beadBusGame, levelCurveAllocator } from "../../module.ts";
import { levelCurve } from "../../src/server/index.ts";
import { CYCLE_ROWS, INITIAL_ROWS, levelRowAt, rowMisses } from "../../src/shared/index.ts";

test("the curve has three fixed rows then a cycle of two, as the generator's table", () => {
  expect(levelCurve.initial.map((r) => r.key)).toEqual(["p1", "p2", "p3"]);
  expect(levelCurve.cycle.map((r) => r.key)).toEqual(["c1", "c2"]);
  const keys = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => curveRowAt(levelCurve, i)?.key);
  expect(keys).toEqual(["p1", "p2", "p3", "c1", "c2", "c1", "c2", "c1"]);
  expect([0, 1, 2, 3, 4, 5, 6, 7].map((i) => levelRowAt(i).key)).toEqual(keys);
  expect(beadBusGame.allocators).toEqual([levelCurveAllocator]);
  expect(levelCurveAllocator).toMatchObject({ id: "level_curve", products: ["level"], default: true });
  expect(levelCurveAllocator.curves).toEqual([levelCurve]);
});

test("the platform ranges and the shared rowMisses agree on every row, at and around each bound", () => {
  for (const row of [...INITIAL_ROWS, ...CYCLE_ROWS]) {
    const curveRow = [...levelCurve.initial, ...levelCurve.cycle].find((r) => r.key === row.key);
    if (curveRow === undefined) throw new Error(row.key);
    for (const width of [row.side.min - 1, row.side.min, row.side.max, row.side.max + 1])
      for (const columns of [row.columns - 1, row.columns, row.columns + 1])
        for (const cars of [row.cars.min - 1, row.cars.min, row.cars.max, row.cars.max + 1]) {
          const attributes = { curve_key: row.key, width, height: row.side.min, columns, cars };
          const fromPlatform = rangeMisses(curveRow, attributes).map((m) => m.attribute);
          const fromShared = rowMisses(row, { width, height: row.side.min, columns, cars });
          expect(fromPlatform).toEqual(fromShared);
          expect(meetsRow(curveRow, { grade: "UNGRADED", attributes })).toBe(fromShared.length === 0);
        }
  }
});

const candidate = (
  id: string,
  key: string,
  cars: number,
  created: number,
  recommended = false,
): AllocationCandidate => ({
  item_id: id,
  product: "level",
  attributes: { curve_key: key, width: INITIAL_ROWS[0]?.side.min ?? 0, height: 6, columns: 2, cars },
  grade: "UNGRADED",
  recommended,
  created_at: `2026-11-29T00:00:0${created}.000Z`,
});

const cells = (n: number) => [
  {
    slot_id: "s1",
    cells: Array.from({ length: n }, (_, i) => ({ cell_id: `c${i}`, product: "level", item_id: null, target: true })),
  },
];

test("each album position takes a level of its row: meeting first, recommended, newest; out of stock stays empty", () => {
  const input: AllocationInput = {
    mode: "EMPTY_ONLY",
    slots: cells(4),
    candidates: [
      candidate("p1-old", "p1", 10, 1),
      candidate("p1-new", "p1", 10, 2),
      candidate("p1-rec", "p1", 10, 1, true),
      candidate("p2-out", "p2", 1, 3), // cars 1 misses p2's range: only taken if nothing meets
      candidate("c1-a", "c1", 30, 1),
    ],
  };
  const { assignments } = levelCurveAllocator.allocate(input);
  expect(assignments.map((a) => a.item_id)).toEqual(["p1-rec", "p2-out", null, "c1-a"]);
  expect(assignments[2]?.empty_reason?.code).toBe(EMPTY_REASONS.CURVE_OUT_OF_STOCK);
  expect(assignments[2]?.empty_reason?.message).toContain("p3");
});

test("the platform reads candidates by the row's equality and ranges", () => {
  const selectors = allocationSelectors(levelCurveAllocator, { mode: "EMPTY_ONLY", slots: cells(2) });
  expect(selectors.map((s) => s.limit)).toEqual([2, 2, 2, 2]);
  const first = selectors[0];
  expect(first?.match).toEqual([
    { attribute: "curve_key", op: "EQ", value: "p1" },
    { attribute: "width", op: "RANGE", value: { min: 6, max: 8 } },
    { attribute: "height", op: "RANGE", value: { min: 6, max: 8 } },
    { attribute: "columns", op: "RANGE", value: { min: 2, max: 2 } },
    { attribute: "cars", op: "RANGE", value: { min: 5, max: 18 } },
  ]);
  expect(selectors[1]?.match).toEqual([{ attribute: "curve_key", op: "EQ", value: "p1" }]);
});
