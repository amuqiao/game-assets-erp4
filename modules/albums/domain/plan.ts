// `:apply-plan` rules (ADR-0026 §3, ADR-0040 A16): a plan is applied whole or not at all. Each entry is judged against
// the locked album — the cell still exists and still holds `from_item_id`, the item is still live, of the cell's
// product, and the product is still declared — and the album as it will be after applying must not hold an item
// twice (an item in a cell the plan does not touch). Entries with both values null only explain why a cell stays
// empty: they are not checked and write nothing. Every conflict is reported at once.
import type { Conflict, ConflictReason } from "./cell-changes.ts";

export interface PlanEntryValue {
  readonly cell_id: string;
  readonly from_item_id: string | null;
  readonly item_id: string | null;
}

export interface PlanFacts {
  /** Every cell of the album (locked with the album row), with its product and item. */
  readonly cells: readonly { readonly id: string; readonly product_id: string; readonly item_id: string | null }[];
  /** Live items locked for the plan, by id → product. */
  readonly alive: ReadonlyMap<string, string>;
  /** Whether the game still declares a product. */
  readonly active: (productId: string) => boolean;
  /** Cells whose slot's conditions the planned item does not satisfy (judged by the use case, M12). */
  readonly specUnmet: ReadonlySet<string>;
}

/** The entries that write: both values null only carries an empty reason. */
export function writingEntries<E extends PlanEntryValue>(entries: readonly E[]): E[] {
  return entries.filter((e) => e.from_item_id !== null || e.item_id !== null);
}

/** Every conflict of the plan with the album; empty when it can be applied. */
export function judgePlan(entries: readonly PlanEntryValue[], facts: PlanFacts): Conflict[] {
  const cells = new Map(facts.cells.map((c) => [c.id, c]));
  const conflicts: Conflict[] = [];
  const writing = writingEntries(entries);
  for (const entry of writing) {
    const cell = cells.get(entry.cell_id);
    const conflict = (reason_code: ConflictReason) =>
      conflicts.push({
        cell_id: entry.cell_id,
        reason_code,
        expected_item_id: entry.from_item_id,
        actual_item_id: cell?.item_id ?? null,
      });
    if (cell === undefined) conflict("CELL_NOT_FOUND");
    else if (cell.item_id !== entry.from_item_id) conflict("CELL_ITEM_CHANGED");
    else if (entry.item_id !== null) {
      const product = facts.alive.get(entry.item_id);
      if (product === undefined) conflict("ITEM_DELETED");
      else if (product !== cell.product_id) conflict("PRODUCT_MISMATCH");
      else if (!facts.active(cell.product_id)) conflict("PRODUCT_FROZEN");
      else if (facts.specUnmet.has(entry.cell_id)) conflict("CELL_SPEC_MISMATCH");
    }
  }
  if (conflicts.length > 0) return conflicts;
  const planned = new Map(writing.map((e) => [e.cell_id, e.item_id]));
  const holders = new Map<string, number>();
  for (const cell of facts.cells) {
    const item = planned.has(cell.id) ? (planned.get(cell.id) ?? null) : cell.item_id;
    if (item !== null) holders.set(item, (holders.get(item) ?? 0) + 1);
  }
  return duplicateConflicts(writing, cells, new Set([...holders].filter(([, n]) => n > 1).map(([item]) => item)));
}

/** ITEM_ALREADY_IN_ALBUM for the entries whose item sits in more than one cell once applied. */
export function duplicateConflicts(
  entries: readonly PlanEntryValue[],
  cells: ReadonlyMap<string, { readonly item_id: string | null }>,
  duplicated: ReadonlySet<string>,
): Conflict[] {
  return entries.flatMap((entry) =>
    entry.item_id !== null && duplicated.has(entry.item_id)
      ? [
          {
            cell_id: entry.cell_id,
            reason_code: "ITEM_ALREADY_IN_ALBUM" as const,
            expected_item_id: entry.from_item_id,
            actual_item_id: cells.get(entry.cell_id)?.item_id ?? null,
          },
        ]
      : [],
  );
}
