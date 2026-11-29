// Deleting items into the trash (I8, I9; ADR-0020 §1, M5 2B): lock the item rows FOR UPDATE (a batch locks all of
// them by id first), then ask `references.holders`; held items answer 409 ITEM_HAS_HOLDERS with `holders[]`, deleted
// ones ITEM_DELETED. A batch runs each item in a savepoint, derived items before their sources. Each delete bumps the
// deletion generation and writes ITEM_DELETE.
import type { ItemOutcome, Tx } from "@erp4/platform";
import { type ItemsDeps, notImplemented } from "./deps.ts";

export async function deleteItem(_tx: Tx, _deps: ItemsDeps, _gameId: string, _itemId: string): Promise<void> {
  return notImplemented("2B");
}

/** One outcome per requested id, in request order (the route answers 207). */
export async function deleteItems(
  _tx: Tx,
  _deps: ItemsDeps,
  _gameId: string,
  _itemIds: readonly string[],
): Promise<ItemOutcome<undefined>[]> {
  return notImplemented("2B");
}
