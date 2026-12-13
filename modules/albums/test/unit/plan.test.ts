// `:apply-plan` judgement (ADR-0026 §3) without a database: each entry against the locked album, both-null entries not
// checked, uniqueness on the album as it will be after applying (items in cells the plan does not touch), every
// conflict at once.
import { expect, test } from "vitest";
import { judgePlan, writingEntries } from "../../domain/plan.ts";

const cells = [
  { id: "c1", product_id: "card", item_id: null },
  { id: "c2", product_id: "card", item_id: "x" },
  { id: "c3", product_id: "card", item_id: "y" },
  { id: "c4", product_id: "deck", item_id: null },
  { id: "c5", product_id: "relic", item_id: null },
];
const facts = (alive: Record<string, string>) => ({
  cells,
  alive: new Map(Object.entries(alive)),
  active: (p: string) => p !== "relic",
  specUnmet: new Set<string>(),
});

test("a plan that still fits has no conflict; swaps within the plan pass", () => {
  expect(
    judgePlan(
      [
        { cell_id: "c1", from_item_id: null, item_id: "a" },
        { cell_id: "c2", from_item_id: "x", item_id: "y" },
        { cell_id: "c3", from_item_id: "y", item_id: "x" },
      ],
      facts({ a: "card", x: "card", y: "card" }),
    ),
  ).toEqual([]);
});

test("both-null entries are not checked, even on a cell filled or removed since", () => {
  const entries = [
    { cell_id: "c2", from_item_id: null, item_id: null },
    { cell_id: "gone", from_item_id: null, item_id: null },
  ];
  expect(writingEntries(entries)).toEqual([]);
  expect(judgePlan(entries, facts({}))).toEqual([]);
});

test("every per-cell conflict at once, the first failing rule of each", () => {
  expect(
    judgePlan(
      [
        { cell_id: "gone", from_item_id: null, item_id: "a" },
        { cell_id: "c1", from_item_id: "z", item_id: "a" },
        { cell_id: "c2", from_item_id: "x", item_id: "deleted" },
        { cell_id: "c4", from_item_id: null, item_id: "a" },
        { cell_id: "c5", from_item_id: null, item_id: "r" },
      ],
      facts({ a: "card", r: "relic" }),
    ),
  ).toEqual([
    { cell_id: "gone", reason_code: "CELL_NOT_FOUND", expected_item_id: null, actual_item_id: null },
    { cell_id: "c1", reason_code: "CELL_ITEM_CHANGED", expected_item_id: "z", actual_item_id: null },
    { cell_id: "c2", reason_code: "ITEM_DELETED", expected_item_id: "x", actual_item_id: "x" },
    { cell_id: "c4", reason_code: "PRODUCT_MISMATCH", expected_item_id: null, actual_item_id: null },
    { cell_id: "c5", reason_code: "PRODUCT_FROZEN", expected_item_id: null, actual_item_id: null },
  ]);
});

test("an item that stays in a cell the plan does not touch is ITEM_ALREADY_IN_ALBUM", () => {
  expect(judgePlan([{ cell_id: "c1", from_item_id: null, item_id: "x" }], facts({ x: "card" }))).toEqual([
    { cell_id: "c1", reason_code: "ITEM_ALREADY_IN_ALBUM", expected_item_id: null, actual_item_id: null },
  ]);
  // Moving it out of its cell in the same plan is fine.
  expect(
    judgePlan(
      [
        { cell_id: "c1", from_item_id: null, item_id: "x" },
        { cell_id: "c2", from_item_id: "x", item_id: null },
      ],
      facts({ x: "card" }),
    ),
  ).toEqual([]);
});
