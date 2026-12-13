// The grade curve allocator (ADR-0030, ADR-0026 §4): cards cycle 入门 → 休闲 → 挑战 along the album, entries that are
// not targets still take their row, an item is used once, out of stock stays empty with the reason; the platform reads
// one selector per grade row, T each.
import { type AllocationCandidate, type AllocationInput, allocationSelectors, EMPTY_REASONS } from "@erp4/sdk";
import { expect, test } from "vitest";
import { cardCurve, cardCurveAllocator, cardLabGame } from "../../module.ts";

const candidate = (id: string, grade: string, created: number, recommended = false): AllocationCandidate => ({
  item_id: id,
  product: "card",
  attributes: {},
  grade,
  recommended,
  created_at: `2026-11-29T00:00:0${created}.000Z`,
});

const cells = (items: readonly (string | null)[], targets: readonly boolean[]) => [
  {
    slot_id: "s1",
    name: "s1",
    conditions: [],
    cells: items.map((item_id, i) => ({ cell_id: `c${i}`, product: "card", item_id, target: targets[i] ?? false })),
  },
];

test("card_curve is the card's default allocator and carries its curve", () => {
  expect(cardLabGame.allocators).toEqual([cardCurveAllocator]);
  expect(cardCurveAllocator).toMatchObject({ id: "card_curve", products: ["card"], default: true });
  expect(cardCurveAllocator.curves).toEqual([cardCurve]);
});

test("entries cycle through the grades; a filled entry keeps its row; recommended first, then newest", () => {
  const input: AllocationInput = {
    mode: "EMPTY_ONLY",
    slots: cells([null, "kept", null, null, null], [true, false, true, true, true]),
    candidates: [
      candidate("s-old", "starter", 1),
      candidate("s-new", "starter", 2),
      candidate("c-rec", "challenge", 1, true),
      candidate("c-new", "challenge", 3),
      candidate("x", "casual", 1),
    ],
  };
  expect(cardCurveAllocator.allocate(input).assignments).toEqual([
    { cell_id: "c0", item_id: "s-new", empty_reason: null },
    { cell_id: "c2", item_id: "c-rec", empty_reason: null },
    { cell_id: "c3", item_id: "s-old", empty_reason: null },
    {
      cell_id: "c4",
      item_id: "x",
      empty_reason: null,
    },
  ]);
});

test("out of stock: the entry stays empty with the row it wanted", () => {
  const input: AllocationInput = {
    mode: "EMPTY_ONLY",
    slots: cells([null, null], [true, true]),
    candidates: [candidate("s", "starter", 1)],
  };
  const [first, second] = cardCurveAllocator.allocate(input).assignments;
  expect(first).toEqual({ cell_id: "c0", item_id: "s", empty_reason: null });
  expect(second?.item_id).toBeNull();
  expect(second?.empty_reason?.code).toBe(EMPTY_REASONS.CURVE_OUT_OF_STOCK);
  expect(second?.empty_reason?.message).toContain("casual");
});

test("the platform reads one selector per grade row the targets use, T = the card targets", () => {
  const selectors = allocationSelectors(cardCurveAllocator, {
    mode: "EMPTY_ONLY",
    slots: cells([null, null, "kept", null], [true, true, false, true]),
  });
  expect(selectors).toEqual([
    { product: "card", grade: "starter", match: [], limit: 3 },
    { product: "card", grade: "casual", match: [], limit: 3 },
  ]);
});
