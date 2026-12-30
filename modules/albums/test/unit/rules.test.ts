// What may be done to an album (ADR-0026 §2, ADR-0040 `actions`) and the `:set-cells` judgments (ADR-0009 §2): a
// deleted album refuses everything first; publishing needs a full draft; request duplicates are 422, conflicts are all
// reported, one per change, the first failing rule.
import { describe, expect, test } from "vitest";
import { duplicateConflicts, judgeChanges, requestIssues } from "../../domain/cell-changes.ts";
import {
  allocateRefusal,
  copyRefusal,
  deleteRefusal,
  editRefusal,
  exportRefusal,
  isFull,
  NO_PUBLISH_CHECKS,
  publishRefusal,
  withdrawRefusal,
} from "../../domain/rules.ts";

const draft = { state: "DRAFT" as const, deleted: false };
const published = { state: "PUBLISHED" as const, deleted: false };
const deletedPublished = { state: "PUBLISHED" as const, deleted: true };
const filled = [{ item_id: "i1" }, { item_id: "i2" }];
const partial = [{ item_id: "i1" }, { item_id: null }, { item_id: null }];

describe("album rules", () => {
  test("a deleted album refuses every operation with ALBUM_DELETED first", () => {
    for (const refusal of [
      editRefusal(deletedPublished),
      withdrawRefusal(deletedPublished),
      allocateRefusal(deletedPublished, 0),
      copyRefusal(deletedPublished),
      deleteRefusal(deletedPublished),
      publishRefusal(deletedPublished, []),
      exportRefusal(deletedPublished),
    ])
      expect(refusal?.code).toBe("ALBUM_DELETED");
  });

  test("drafts are edited and allocated (with cells); published albums are withdrawn and exported", () => {
    expect(editRefusal(draft)).toBeNull();
    expect(editRefusal(published)?.code).toBe("ALBUM_PUBLISHED");
    expect(withdrawRefusal(draft)?.code).toBe("ALBUM_NOT_PUBLISHED");
    expect(withdrawRefusal(published)).toBeNull();
    expect(allocateRefusal(draft, 0)?.code).toBe("ALBUM_HAS_NO_CELLS");
    expect(allocateRefusal(draft, 1)).toBeNull();
    expect(allocateRefusal(published, 1)?.code).toBe("ALBUM_PUBLISHED");
    expect(exportRefusal(draft)?.code).toBe("ALBUM_NOT_PUBLISHED");
    expect(exportRefusal(published)).toBeNull();
    expect(copyRefusal(published)).toBeNull();
    expect(deleteRefusal(published)).toBeNull();
  });

  test("only a full draft is published: at least one cell and no empty cell", () => {
    expect(isFull([])).toBe(false);
    expect(isFull(filled)).toBe(true);
    expect(publishRefusal(draft, filled)).toBeNull();
    expect(publishRefusal(draft, partial)).toEqual({ code: "ALBUM_NOT_FULL", reason: "还有 2 格未填" });
    expect(publishRefusal(draft, [])).toEqual({ code: "ALBUM_NOT_FULL", reason: "册没有格" });
    expect(publishRefusal(published, filled)?.code).toBe("ALBUM_PUBLISHED");
  });

  test("publishing refuses in order: filled, stale slots, unmet conditions, unapproved items, delivery problems, missing exporter; with located problems", () => {
    const stale = [{ slot_index: 1, name: "旧" }];
    const unmet = [{ slot_index: 0, cell_id: "c9", slot_name: "新" }];
    const located = { slot_index: 0, cell_id: "c8", code: "ITEM_NOT_APPROVED", message: "未采用" };
    const unapproved = [{ ...located, unapproved_item_ids: ["i8"] }];
    const delivery = [{ slot_index: 2, cell_id: "c7", code: "GRID_MISMATCH", message: "宽不对" }];
    const all = { stale, unmet, unapproved, delivery, exporter_missing: true };
    expect(publishRefusal(draft, partial, all)?.code).toBe("ALBUM_NOT_FULL");
    const staleRefusal = publishRefusal(draft, filled, all);
    expect(staleRefusal?.code).toBe("ALBUM_SLOTS_STALE");
    expect(staleRefusal?.problems).toEqual([expect.objectContaining({ slot_index: 1 })]);
    const unmetRefusal = publishRefusal(draft, filled, { ...all, stale: [] });
    expect(unmetRefusal?.code).toBe("ALBUM_SPEC_UNMET");
    expect(unmetRefusal?.problems).toEqual([expect.objectContaining({ slot_index: 0, cell_id: "c9" })]);
    const unapprovedRefusal = publishRefusal(draft, filled, { ...all, stale: [], unmet: [] });
    expect(unapprovedRefusal?.code).toBe("ALBUM_ITEMS_NOT_APPROVED");
    expect(unapprovedRefusal?.problems).toEqual([located]);
    const deliveryRefusal = publishRefusal(draft, filled, { ...all, stale: [], unmet: [], unapproved: [] });
    expect(deliveryRefusal?.code).toBe("ALBUM_DELIVERY_UNMET");
    expect(deliveryRefusal?.problems).toEqual(delivery);
    expect(publishRefusal(draft, filled, { ...NO_PUBLISH_CHECKS, exporter_missing: true })?.code).toBe(
      "EXPORTER_NOT_FOUND",
    );
  });
});

describe("cell changes", () => {
  test("a cell twice or an item into two cells is a request problem at the later change", () => {
    expect(
      requestIssues([
        { cell_id: "c1", expected_item_id: null, item_id: "i1" },
        { cell_id: "c2", expected_item_id: null, item_id: "i1" },
        { cell_id: "c1", expected_item_id: null, item_id: null },
        { cell_id: "c3", expected_item_id: null, item_id: null },
        { cell_id: "c4", expected_item_id: null, item_id: null },
      ]).map((i) => i.path),
    ).toEqual([
      ["changes", 1],
      ["changes", 2],
    ]);
    // Clearing several cells is not a duplicate item.
    expect(requestIssues([{ cell_id: "c1", expected_item_id: "i1", item_id: null }])).toEqual([]);
  });

  test("conflicts are judged per change in rule order and all reported", () => {
    const cells = new Map([
      ["c1", { product_id: "card", item_id: null }],
      ["c2", { product_id: "card", item_id: "i9" }],
      ["c3", { product_id: "card", item_id: null }],
      ["c4", { product_id: "deck", item_id: null }],
      ["c5", { product_id: "relic", item_id: null }],
      ["c6", { product_id: "relic", item_id: "r1" }],
    ]);
    const conflicts = judgeChanges(
      [
        { cell_id: "gone", expected_item_id: null, item_id: "i1" },
        { cell_id: "c2", expected_item_id: null, item_id: "i1" },
        { cell_id: "c1", expected_item_id: null, item_id: "dead" },
        { cell_id: "c3", expected_item_id: null, item_id: "nobody" },
        { cell_id: "c4", expected_item_id: null, item_id: "i1" },
        { cell_id: "c5", expected_item_id: null, item_id: "r2" },
        { cell_id: "c6", expected_item_id: "r1", item_id: null },
      ],
      {
        cells,
        alive: new Map([
          ["i1", "card"],
          ["r2", "relic"],
        ]),
        deleted: new Set(["dead"]),
        active: (p) => p !== "relic",
        specUnmet: new Set<string>(["c5"]),
      },
    );
    expect(conflicts.map((c) => [c.cell_id, c.reason_code, c.actual_item_id])).toEqual([
      ["gone", "CELL_NOT_FOUND", null],
      ["c2", "CELL_ITEM_CHANGED", "i9"],
      ["c1", "ITEM_DELETED", null],
      ["c3", "ITEM_NOT_ELIGIBLE", null],
      ["c4", "PRODUCT_MISMATCH", null],
      ["c5", "PRODUCT_FROZEN", null],
    ]);
  });

  test("an item that fails its slot's conditions is a CELL_SPEC_MISMATCH after the other checks pass", () => {
    const conflicts = judgeChanges(
      [
        { cell_id: "c1", expected_item_id: null, item_id: "i1" },
        { cell_id: "c2", expected_item_id: "old", item_id: null },
      ],
      {
        cells: new Map([
          ["c1", { product_id: "card", item_id: null }],
          ["c2", { product_id: "card", item_id: "old" }],
        ]),
        alive: new Map([["i1", "card"]]),
        deleted: new Set<string>(),
        active: () => true,
        specUnmet: new Set(["c1", "c2"]),
      },
    );
    // Clearing a cell needs no condition.
    expect(conflicts.map((c) => [c.cell_id, c.reason_code])).toEqual([["c1", "CELL_SPEC_MISMATCH"]]);
  });

  test("after writing, duplicated items are reported on the changes that placed them", () => {
    const cells = new Map([
      ["c1", { product_id: "card", item_id: null }],
      ["c2", { product_id: "card", item_id: "i2" }],
    ]);
    expect(
      duplicateConflicts(
        [
          { cell_id: "c1", expected_item_id: null, item_id: "i1" },
          { cell_id: "c2", expected_item_id: "i2", item_id: "i3" },
        ],
        cells,
        new Set(["i1"]),
      ),
    ).toEqual([{ cell_id: "c1", reason_code: "ITEM_ALREADY_IN_ALBUM", expected_item_id: null, actual_item_id: null }]);
  });
});

test("only empty cells in verified optional slots may pass publication", () => {
  const checks = { ...NO_PUBLISH_CHECKS, optionalSlotIds: new Set(["a", "b"]) };
  const cells = ["a", "b"].map((slot_id) => ({ slot_id, item_id: null }));
  expect(publishRefusal(draft, [...filled, ...cells], checks)).toBeNull();
  expect(publishRefusal(draft, [...cells, { slot_id: "c", item_id: null }], checks)?.code).toBe("ALBUM_NOT_FULL");
});
