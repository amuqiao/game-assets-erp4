// The item trash kind (ADR-0020 §2–§3, ADR-0013 §3; M5 2B): listed by deletion time; within a batch sources are
// restored before derived items (a source must not be in the trash unless restored earlier in the batch:
// TRASH_SOURCE_MISSING) and purged after them; purging regrades the items derived from it in the same transaction and
// records the time the file became unreferenced. Lock order: ladder rows FOR SHARE → items FOR UPDATE → album rows.
import type { TrashKind } from "@erp4/platform";
import type { ItemsDeps } from "../application/deps.ts";
import { listDeletedItems, orderItems, purgeItem, restoreItem } from "../application/trash-items.ts";

export function itemTrashKind(deps: ItemsDeps): TrashKind {
  return {
    kind: "ITEM",
    restoreAfter: [],
    list: (tx, query) => listDeletedItems(tx, deps, query),
    order: (tx, gameId, ids, action) => orderItems(tx, deps, gameId, ids, action),
    restore: (tx, gameId, target) => restoreItem(tx, deps, gameId, target),
    purge: (tx, gameId, target) => purgeItem(tx, deps, gameId, target),
  };
}
