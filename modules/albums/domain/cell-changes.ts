// `:set-cells` rules (ADR-0026 §2, ADR-0009 §2, ADR-0040 A12): a request may not name a cell twice nor put one item
// into two cells (422); then each change is judged against the locked cell and the locked items, and every conflict is
// reported at once (409, nothing written). Whether an item already sits in a cell outside the request is judged on the
// whole album after writing, by the database's deferred unique constraint (see the use case), so swaps in one request
// pass.
import type { Issue } from "./issues.ts";

export interface CellChange {
  readonly cell_id: string;
  readonly expected_item_id: string | null;
  readonly item_id: string | null;
}

export type ConflictReason =
  | "CELL_ITEM_CHANGED"
  | "CELL_NOT_FOUND"
  | "ITEM_NOT_ELIGIBLE"
  | "ITEM_ALREADY_IN_ALBUM"
  | "PRODUCT_MISMATCH"
  | "ITEM_DELETED"
  | "PRODUCT_FROZEN"
  | "CELL_SPEC_MISMATCH";

export interface Conflict {
  readonly cell_id: string;
  readonly reason_code: ConflictReason;
  readonly expected_item_id: string | null;
  readonly actual_item_id: string | null;
}

/** Duplicates within one request, pointing at the later change (`/changes/<i>`). */
export function requestIssues(changes: readonly CellChange[]): Issue[] {
  const issues: Issue[] = [];
  const cells = new Set<string>();
  const items = new Set<string>();
  for (const [index, change] of changes.entries()) {
    if (cells.has(change.cell_id))
      issues.push({ path: ["changes", index], code: "DUPLICATE", message: `格 ${change.cell_id} 在请求里出现了两次` });
    cells.add(change.cell_id);
    if (change.item_id !== null) {
      if (items.has(change.item_id))
        issues.push({
          path: ["changes", index],
          code: "DUPLICATE",
          message: `件 ${change.item_id} 在请求里放进了两格`,
        });
      items.add(change.item_id);
    }
  }
  return issues;
}

export interface JudgedCell {
  readonly product_id: string;
  readonly item_id: string | null;
}

export interface ChangeFacts {
  /** The album's cells named by the request (locked). */
  readonly cells: ReadonlyMap<string, JudgedCell>;
  /** Live items locked for the request, by id → product. */
  readonly alive: ReadonlyMap<string, string>;
  /** Items of the game that exist but are deleted. */
  readonly deleted: ReadonlySet<string>;
  /** Whether the game still declares a product. */
  readonly active: (productId: string) => boolean;
  /** Cells whose slot's conditions the item to place does not satisfy (judged by the use case, M12). */
  readonly specUnmet: ReadonlySet<string>;
}

/**
 * One conflict per failing change, the first failing rule: the cell exists → it holds what the client saw → the item
 * is live (deleted: ITEM_DELETED; unknown: ITEM_NOT_ELIGIBLE) → it is the cell's product → the product is still
 * declared → it satisfies the slot's conditions (CELL_SPEC_MISMATCH). Clearing a cell needs only the first two.
 */
export function judgeChanges(changes: readonly CellChange[], facts: ChangeFacts): Conflict[] {
  const conflicts: Conflict[] = [];
  for (const change of changes) {
    const cell = facts.cells.get(change.cell_id);
    const conflict = (reason_code: ConflictReason) =>
      conflicts.push({
        cell_id: change.cell_id,
        reason_code,
        expected_item_id: change.expected_item_id,
        actual_item_id: cell?.item_id ?? null,
      });
    if (cell === undefined) conflict("CELL_NOT_FOUND");
    else if (cell.item_id !== change.expected_item_id) conflict("CELL_ITEM_CHANGED");
    else if (change.item_id !== null) {
      const product = facts.alive.get(change.item_id);
      if (product === undefined) conflict(facts.deleted.has(change.item_id) ? "ITEM_DELETED" : "ITEM_NOT_ELIGIBLE");
      else if (product !== cell.product_id) conflict("PRODUCT_MISMATCH");
      else if (!facts.active(cell.product_id)) conflict("PRODUCT_FROZEN");
      else if (facts.specUnmet.has(change.cell_id)) conflict("CELL_SPEC_MISMATCH");
    }
  }
  return conflicts;
}

/** Conflicts for the changes whose item, after writing, sits in more than one cell of the album. */
export function duplicateConflicts(
  changes: readonly CellChange[],
  cells: ReadonlyMap<string, JudgedCell>,
  duplicated: ReadonlySet<string>,
): Conflict[] {
  return changes.flatMap((change) =>
    change.item_id !== null && duplicated.has(change.item_id)
      ? [
          {
            cell_id: change.cell_id,
            reason_code: "ITEM_ALREADY_IN_ALBUM" as const,
            expected_item_id: change.expected_item_id,
            actual_item_id: cells.get(change.cell_id)?.item_id ?? null,
          },
        ]
      : [],
  );
}
