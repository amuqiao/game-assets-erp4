// The dev command `erp4 dev clear-items` (D1; ADR-0038 §2, ADR-0020 §1, M5 2E): physically removes every item of a
// product, deleted ones included, after `confirm` matched the product id (DEV_CONFIRMATION_MISMATCH). Locked as a
// purge is (ladder rows of the product and of everything made from it FOR SHARE → its items FOR UPDATE in id order);
// any holder outside the product — a live item of another product made from one of them, an album, an unfinished Job —
// refuses the whole request (409 ITEM_HAS_HOLDERS with `holders[]`, agent 裁决，M5), nothing is cleared in part. Items
// made from them are regraded in the same transaction and files no row references any more are marked unreferenced,
// as a purge does. One ITEM_CLEAR record on the product with source DEV.
import { AppError, type ObjectRef, type Tx, withContext } from "@erp4/platform";
import type { ItemsDeps } from "./deps.ts";
import { heldError, holdersOf } from "./holders.ts";
import { lockPurgeLadders, regrade } from "./trash-items.ts";

export async function clearItems(
  tx: Tx,
  deps: ItemsDeps,
  gameId: string,
  request: { readonly product_id: string; readonly confirm: string },
): Promise<{ deleted: number }> {
  if (request.confirm !== request.product_id)
    throw new AppError("DEV_CONFIRMATION_MISMATCH", { detail: `确认文字应为产品 id「${request.product_id}」` });
  const deleted = await clearProductItems(tx, deps, gameId, request.product_id);
  await withContext({ source: "DEV" }, () =>
    deps.audit.record(tx, {
      object: { kind: "PRODUCT", id: request.product_id, name: request.product_id },
      action: "ITEM_CLEAR",
      before: { items: deleted },
      after: { items: 0 },
    }),
  );
  return { deleted };
}

/** The removal itself, no confirmation and no audit: the dev clear and the deletion of a product (ADR-0043 §5) share it. */
export async function clearProductItems(tx: Tx, deps: ItemsDeps, gameId: string, productId: string): Promise<number> {
  const catalog = await deps.catalogs.load(tx, gameId);
  if (catalog.product(productId) === undefined) throw new AppError("NOT_FOUND", { detail: `产品 ${productId}` });
  const ids = await deps.clear.productItemIds(tx, gameId, productId);
  await lockPurgeLadders(tx, deps, gameId, ids);
  const records = await deps.trash.lock(tx, gameId, ids);
  const clearing = new Set(records.map((r) => r.id));
  const holders: ObjectRef[] = [];
  for (const list of (await holdersOf(tx, deps, catalog, [...clearing])).values())
    for (const holder of list)
      if (!(holder.kind === "ITEM" && clearing.has(holder.id)) && !holders.some((h) => sameRef(h, holder)))
        holders.push(holder);
  if (holders.length > 0) throw heldError(holders);
  const descendants = (await deps.trash.descendants(tx, gameId, [...clearing])).filter((d) => !clearing.has(d.id));
  await deps.images.unpinItems(tx, [...clearing]);
  await deps.audio.unpinItems(tx, [...clearing]);
  const renderDigests = await deps.items.renderDigests(tx, [...clearing]);
  const deleted = await deps.clear.removeAll(tx, [...clearing]);
  if (deleted !== clearing.size) throw new Error(`Cleared ${deleted} of ${clearing.size} locked items`);
  // Conditions may follow source paths: what was made from them loses the attributes it read (ADR-0023 §4).
  await regrade(tx, deps, catalog, gameId, descendants);
  await deps.trash.unreference(tx, [
    ...renderDigests,
    ...records.flatMap((r) => [r.content_sha256, ...(r.report_sha256 === null ? [] : [r.report_sha256])]),
  ]);
  return deleted;
}

const sameRef = (a: ObjectRef, b: ObjectRef) => a.kind === b.kind && a.id === b.id;
