// The structure rules (ADR-0026 §1–§2): checking a requested structure in a fixed rule order, expanding requirements
// into cells, and reconciling a structure change (ids kept, empty cells dropped first, then filled cells from the end,
// growth appended, `removed` the same list the preview and the real request use).
import { describe, expect, test } from "vitest";
import {
  type CellState,
  checkStructure,
  expandStructure,
  orderCells,
  type ProductStatus,
  reconcileStructure,
  requirementsOf,
  type SlotState,
} from "../../domain/structure.ts";

const LIMITS = { slots: 3, cells: 6 };
const status =
  (deactivated: string[] = [], missing: string[] = []) =>
  (id: string): ProductStatus =>
    missing.includes(id) ? "MISSING" : deactivated.includes(id) ? "DEACTIVATED" : "ACTIVE";
const empty = { slotIds: new Set<string>(), cells: [] };

function sequence(prefix: string) {
  let n = 0;
  return () => {
    n += 1;
    return `${prefix}${n}`;
  };
}

describe("checkStructure", () => {
  test("shape problems come first, all at once, with pointers into the body", () => {
    const refusal = checkStructure(
      [
        { id: "s1", name: "一", requirements: [{ product_id: "card", count: 0 }] },
        {
          id: "s1",
          name: "二",
          requirements: [
            { product_id: "card", count: 1 },
            { product_id: "card", count: 2 },
          ],
        },
      ],
      empty,
      status([], ["card"]),
      LIMITS,
    );
    expect(refusal?.code).toBe("VALIDATION_FAILED");
    expect(refusal?.issues.map((i) => [i.path.join("/"), i.code])).toEqual([
      ["slots/0/requirements/0/count", "OUT_OF_RANGE"],
      ["slots/1/id", "DUPLICATE"],
      ["slots/1/requirements/1/product_id", "DUPLICATE"],
    ]);
  });

  test("then slot ids of this album, products known, deactivated products, limits", () => {
    expect(checkStructure([{ id: "x", name: "一", requirements: [] }], empty, status(), LIMITS)?.code).toBe(
      "ALBUM_SLOT_NOT_FOUND",
    );
    const missing = checkStructure(
      [{ name: "一", requirements: [{ product_id: "ghost", count: 1 }] }],
      empty,
      status([], ["ghost"]),
      LIMITS,
    );
    expect(missing?.code).toBe("PRODUCT_NOT_FOUND");
    expect(missing?.issues[0]?.path).toEqual(["slots", 0, "requirements", 0, "product_id"]);
    expect(
      checkStructure(
        [{ name: "一", requirements: [{ product_id: "relic", count: 1 }] }],
        empty,
        status(["relic"]),
        LIMITS,
      )?.code,
    ).toBe("PRODUCT_DEACTIVATED");
    expect(
      checkStructure([{ name: "一", requirements: [{ product_id: "card", count: 7 }] }], empty, status(), LIMITS)?.code,
    ).toBe("ALBUM_LIMIT_EXCEEDED");
    expect(
      checkStructure(
        Array.from({ length: 4 }, () => ({ name: "位", requirements: [] })),
        empty,
        status(),
        LIMITS,
      )?.code,
    ).toBe("ALBUM_LIMIT_EXCEEDED");
    expect(
      checkStructure([{ name: "一", requirements: [{ product_id: "card", count: 6 }] }], empty, status(), LIMITS),
    ).toBeNull();
  });

  test("a deactivated product may be kept or reduced in its slot, never added or increased", () => {
    const cells: CellState[] = [
      { id: "c1", slot_id: "s1", product_id: "relic", item_id: "i1", ordinal: 0 },
      { id: "c2", slot_id: "s1", product_id: "relic", item_id: null, ordinal: 1 },
    ];
    const current = { slotIds: new Set(["s1"]), cells };
    const check = (slots: Parameters<typeof checkStructure>[0]) =>
      checkStructure(slots, current, status(["relic"]), LIMITS)?.code ?? null;
    expect(check([{ id: "s1", name: "一", requirements: [{ product_id: "relic", count: 2 }] }])).toBeNull();
    expect(check([{ id: "s1", name: "一", requirements: [{ product_id: "relic", count: 1 }] }])).toBeNull();
    expect(check([{ id: "s1", name: "一", requirements: [] }])).toBeNull();
    expect(check([{ id: "s1", name: "一", requirements: [{ product_id: "relic", count: 3 }] }])).toBe(
      "PRODUCT_DEACTIVATED",
    );
    // Moving it to a new slot is adding it there.
    expect(check([{ name: "新", requirements: [{ product_id: "relic", count: 1 }] }])).toBe("PRODUCT_DEACTIVATED");
  });
});

describe("expandStructure and requirementsOf", () => {
  test("each requirement becomes count empty cells, products sorted; requirements read back sorted by product", () => {
    const { slots, cells } = expandStructure(
      [
        {
          name: "一",
          requirements: [
            { product_id: "deck", count: 1 },
            { product_id: "card", count: 2 },
          ],
        },
        { name: "二", requirements: [] },
      ],
      sequence("id"),
    );
    expect(slots).toEqual([
      { id: "id1", name: "一", position: 0 },
      { id: "id2", name: "二", position: 1 },
    ]);
    expect(cells.map((c) => [c.slot_id, c.product_id, c.ordinal])).toEqual([
      ["id1", "card", 0],
      ["id1", "card", 1],
      ["id1", "deck", 0],
    ]);
    expect(requirementsOf(cells.map((c) => ({ ...c, item_id: null }))).get("id1")).toEqual([
      { product_id: "card", count: 2 },
      { product_id: "deck", count: 1 },
    ]);
  });
});

describe("reconcileStructure", () => {
  const slots: SlotState[] = [
    { id: "s1", name: "一", position: 0 },
    { id: "s2", name: "二", position: 1 },
  ];
  // s1: card × 4 (filled, empty, filled, empty), deck × 1 (filled); s2: card × 1 (filled).
  const cells: CellState[] = [
    { id: "a", slot_id: "s1", product_id: "card", item_id: "i1", ordinal: 0 },
    { id: "b", slot_id: "s1", product_id: "card", item_id: null, ordinal: 1 },
    { id: "c", slot_id: "s1", product_id: "card", item_id: "i2", ordinal: 2 },
    { id: "d", slot_id: "s1", product_id: "card", item_id: null, ordinal: 3 },
    { id: "e", slot_id: "s1", product_id: "deck", item_id: "i3", ordinal: 0 },
    { id: "f", slot_id: "s2", product_id: "card", item_id: "i4", ordinal: 0 },
  ];
  const current = { slots, cells };

  test("shrinking drops empty cells first, then filled cells from the end, and renumbers the survivors", () => {
    const keepThree = reconcileStructure(
      [
        {
          id: "s1",
          name: "一",
          requirements: [
            { product_id: "card", count: 3 },
            { product_id: "deck", count: 1 },
          ],
        },
        { id: "s2", name: "二", requirements: [{ product_id: "card", count: 1 }] },
      ],
      current,
      sequence("n"),
    );
    expect(keepThree.removed.map((c) => c.id)).toEqual(["d"]);
    expect(keepThree.renumbered).toEqual([]);

    const keepOne = reconcileStructure(
      [
        {
          id: "s1",
          name: "一",
          requirements: [
            { product_id: "card", count: 1 },
            { product_id: "deck", count: 1 },
          ],
        },
        { id: "s2", name: "二", requirements: [{ product_id: "card", count: 1 }] },
      ],
      current,
      sequence("n"),
    );
    // Both empties go, then the filled cell at the end (c); a survives at ordinal 0.
    expect(keepOne.removed.map((c) => c.id)).toEqual(["b", "c", "d"]);
    expect(keepOne.removed.filter((c) => c.item_id !== null).map((c) => c.item_id)).toEqual(["i2"]);
    expect(keepOne.renumbered).toEqual([]);
    expect(keepOne.added).toEqual([]);
  });

  test("survivors are renumbered when an earlier cell goes", () => {
    const plan = reconcileStructure(
      [
        { id: "s2", name: "二", requirements: [] },
        { id: "s1", name: "一", requirements: [{ product_id: "card", count: 2 }] },
      ],
      {
        slots,
        cells: [
          { id: "x", slot_id: "s1", product_id: "card", item_id: null, ordinal: 0 },
          { id: "y", slot_id: "s1", product_id: "card", item_id: "i1", ordinal: 1 },
          { id: "z", slot_id: "s1", product_id: "card", item_id: "i2", ordinal: 2 },
        ],
      },
      sequence("n"),
    );
    expect(plan.removed.map((c) => c.id)).toEqual(["x"]);
    expect(plan.renumbered).toEqual([
      { id: "y", ordinal: 0 },
      { id: "z", ordinal: 1 },
    ]);
    // Array order is position.
    expect(plan.slots.map((s) => [s.id, s.position])).toEqual([
      ["s2", 0],
      ["s1", 1],
    ]);
  });

  test("growth appends cells; new slots get new cells; absent slots and dropped products leave with their cells", () => {
    const plan = reconcileStructure(
      [
        {
          id: "s1",
          name: "第一",
          requirements: [
            { product_id: "card", count: 5 },
            { product_id: "box", count: 1 },
          ],
        },
        { name: "新", requirements: [{ product_id: "deck", count: 2 }] },
      ],
      current,
      sequence("n"),
    );
    expect(plan.slots).toEqual([
      { id: "s1", name: "第一", position: 0, isNew: false },
      { id: "n3", name: "新", position: 1, isNew: true },
    ]);
    expect(plan.removedSlotIds).toEqual(["s2"]);
    // deck dropped from s1, s2 gone: removed in album order.
    expect(plan.removed.map((c) => c.id)).toEqual(["e", "f"]);
    expect(plan.added.map((c) => [c.slot_id, c.product_id, c.ordinal])).toEqual([
      ["s1", "card", 4],
      ["s1", "box", 0],
      ["n3", "deck", 0],
      ["n3", "deck", 1],
    ]);
  });

  test("orderCells sorts by slot position, product, ordinal", () => {
    const shuffled = [cells[5], cells[4], cells[2], cells[0]] as CellState[];
    expect(orderCells(slots, shuffled).map((c) => c.id)).toEqual(["a", "c", "e", "f"]);
  });
});
