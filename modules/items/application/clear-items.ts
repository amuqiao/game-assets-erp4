// The dev command `erp4 dev clear-items` (D1; ADR-0038 §2, ADR-0020 §1, M5 2E): physically removes every item of a
// product after `confirm` matched the product id (DEV_CONFIRMATION_MISMATCH); any holder refuses the whole request
// (409 ITEM_HAS_HOLDERS with `holders[]`), nothing is cleared in part. Writes ITEM_CLEAR with source DEV.
import type { Tx } from "@erp4/platform";
import { type ItemsDeps, notImplemented } from "./deps.ts";

export async function clearItems(
  _tx: Tx,
  _deps: ItemsDeps,
  _gameId: string,
  _request: { readonly product_id: string; readonly confirm: string },
): Promise<{ deleted: number }> {
  return notImplemented("2E");
}
