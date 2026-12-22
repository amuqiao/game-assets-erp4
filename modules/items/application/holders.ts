// Who holds items (ADR-0020 §1, ADR-0013 §2): live items made from them (the items module's own holders) and every
// holder the other modules register (albums not deleted, inputs of unfinished Jobs), through the platform's
// `references` — callable once assembly froze it. Deleting, purging and the trash's `purge` action judge here; the
// items' `delete` action asks the same two sources (`heldIds` in views.ts).
import { AppError, type ObjectRef, type References, type Tx } from "@erp4/platform";
import type { Catalog } from "../domain/products.ts";
import type { ItemStore } from "./ports.ts";
import { referenceHolders } from "./reference-holders.ts";
import type { ItemTrashStore } from "./trash-ports.ts";
import { titleOf } from "./views.ts";

/** The holders of each of `ids` (only held ids are keys), each holder once, own derived items first. */
export async function holdersOf(
  tx: Tx,
  deps: { readonly items: ItemStore; readonly trash: ItemTrashStore; readonly references: References },
  catalog: Catalog,
  ids: readonly string[],
): Promise<ReadonlyMap<string, readonly ObjectRef[]>> {
  const held = new Map<string, ObjectRef[]>();
  const add = (id: string, holder: ObjectRef) => {
    const list = held.get(id) ?? [];
    if (!list.some((h) => h.kind === holder.kind && h.id === holder.id)) list.push(holder);
    held.set(id, list);
  };
  if (ids.length === 0) return held;
  for (const d of await deps.trash.liveDerived(tx, ids))
    add(d.source_item_id, { kind: "ITEM", id: d.id, name: titleOf(catalog, d) || d.id });
  for (const h of await referenceHolders(tx, deps, ids)) add(h.id, h.holder);
  return held;
}

/** 409 ITEM_HAS_HOLDERS listing the holders (ADR-0040 §1.5 `holders[]`). */
export function heldError(holders: readonly ObjectRef[]): AppError {
  return new AppError("ITEM_HAS_HOLDERS", {
    detail: `仍被引用：${holders.map((h) => h.name).join("、")}`,
    extensions: { holders },
  });
}
