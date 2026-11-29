// Deleting items into the trash (I8, I9; ADR-0020 §1, M5 2B): lock the item rows FOR UPDATE (a batch locks all of
// them by id first), then ask who holds them (`holdersOf`: live derived items and `references.holders`); held items
// answer 409 ITEM_HAS_HOLDERS with `holders[]`, deleted ones ITEM_DELETED. A batch runs each item in a savepoint,
// derived items before their sources (a derived item deleted earlier in the batch no longer holds its source). Each
// delete bumps the deletion generation and writes ITEM_DELETE in the same savepoint.
import { AppError, eachInSavepoint, type ItemOutcome, type ObjectRef, type Tx } from "@erp4/platform";
import type { Catalog } from "../domain/products.ts";
import { derivedFirst } from "../domain/trash-order.ts";
import type { ItemsDeps } from "./deps.ts";
import { heldError, holdersOf } from "./holders.ts";
import { isItemId } from "./problems.ts";
import type { TrashItemRecord } from "./trash-ports.ts";
import { titleOf } from "./views.ts";

/** The audited fields of deletion and the trash: what changes, and enough to recognise the item. */
export function trashSnapshot(record: TrashItemRecord): Record<string, unknown> {
  return {
    product_id: record.product_id,
    grade: record.grade,
    deleted_at: record.deleted_at?.toISOString() ?? null,
    deletion_generation: record.deletion_generation,
  };
}

export function itemRefOf(catalog: Catalog, record: TrashItemRecord): ObjectRef {
  return { kind: "ITEM", id: record.id, name: titleOf(catalog, record) || record.id };
}

export const itemNotFound = (itemId: string) => new AppError("NOT_FOUND", { detail: `件 ${itemId}` });

/**
 * Runs `work` for each position of a batch in the order `ranked` gives (ids it does not know run last), each in its
 * own savepoint, and hands the outcomes back in request order.
 */
export async function inRankedOrder<T>(
  tx: Tx,
  ids: readonly string[],
  ranked: readonly string[],
  work: (id: string) => Promise<T>,
): Promise<ItemOutcome<T>[]> {
  const rank = new Map(ranked.map((id, index) => [id, index]));
  const rankOf = (id: string) => rank.get(id) ?? rank.get(id.toLowerCase()) ?? ranked.length;
  const positions = ids
    .map((_, index) => index)
    .sort((a, b) => rankOf(ids[a] as string) - rankOf(ids[b] as string) || a - b);
  const outcomes = await eachInSavepoint(tx, positions, (position) => work(ids[position] as string));
  const byPosition = new Map(positions.map((position, index) => [position, outcomes[index] as ItemOutcome<T>]));
  return ids.map((_, index) => byPosition.get(index) as ItemOutcome<T>);
}

/** One item, already locked: 404, ITEM_DELETED, holders, then the soft deletion and its record. */
async function deleteLocked(
  tx: Tx,
  deps: ItemsDeps,
  gameId: string,
  catalog: Catalog,
  itemId: string,
): Promise<undefined> {
  const [record] = isItemId(itemId) ? await deps.trash.read(tx, gameId, [itemId]) : [];
  if (record === undefined) throw itemNotFound(itemId);
  if (record.deleted_at !== null) throw new AppError("ITEM_DELETED");
  const holders = (await holdersOf(tx, deps, catalog, [record.id])).get(record.id);
  if (holders !== undefined) throw heldError(holders);
  const deleted = await deps.trash.markDeleted(tx, record.id);
  await deps.audit.record(tx, {
    object: itemRefOf(catalog, record),
    action: "ITEM_DELETE",
    before: trashSnapshot(record),
    after: trashSnapshot(deleted),
  });
  return undefined;
}

export async function deleteItem(tx: Tx, deps: ItemsDeps, gameId: string, itemId: string): Promise<void> {
  const catalog = await deps.catalogs.load(tx, gameId);
  await deps.trash.lock(tx, gameId, [itemId]);
  await deleteLocked(tx, deps, gameId, catalog, itemId);
}

/** One outcome per requested id, in request order (the route answers 207). */
export async function deleteItems(
  tx: Tx,
  deps: ItemsDeps,
  gameId: string,
  itemIds: readonly string[],
): Promise<ItemOutcome<undefined>[]> {
  const catalog = await deps.catalogs.load(tx, gameId);
  // Every item of the batch locked at once, in id order, before any is judged (ADR-0020 §1).
  const known = (await deps.trash.lock(tx, gameId, itemIds)).map((r) => r.id);
  const links = await deps.items.sourcesOf(tx, known);
  return inRankedOrder(tx, itemIds, derivedFirst(known, links), (id) => deleteLocked(tx, deps, gameId, catalog, id));
}
