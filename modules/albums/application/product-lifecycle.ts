// What the product lifecycle asks of albums (ADR-0043 §5): a published album that holds a product's cells blocks the
// change (withdraw it first); deleting a product takes its slots and cells out of the unpublished albums (cells are
// not holders, the product's items leave with them); renaming moves the cells to the new product id. Unpublished
// includes the albums in the trash. Every album it touches gets a new revision.
import type { Audit, ObjectRef, Tx } from "@erp4/platform";
import type { ProductLifecycleStore } from "./lifecycle-ports.ts";

type Deps = { readonly lifecycle: ProductLifecycleStore; readonly audit: Audit };

export async function publishedHolders(tx: Tx, deps: Deps, gameId: string, productId: string): Promise<ObjectRef[]> {
  return (await deps.lifecycle.publishedWith(tx, gameId, productId)).map((a) => ({
    kind: "ALBUM" as const,
    id: a.id,
    name: a.name,
  }));
}

export async function removeProduct(tx: Tx, deps: Deps, gameId: string, productId: string) {
  return deps.lifecycle.removeProduct(tx, gameId, productId);
}

export async function renameProduct(tx: Tx, deps: Deps, gameId: string, rename: { from: string; to: string }) {
  return deps.lifecycle.renameProduct(tx, gameId, rename.from, rename.to);
}

/**
 * Items about to leave for the trash (no longer fit their product) are taken out of the unpublished albums' cells first:
 * the cells stay, empty, and each album's audit records which cells and why. Published albums are not touched (they block).
 */
export async function releaseItems(tx: Tx, deps: Deps, gameId: string, itemIds: readonly string[], reason: string) {
  if (itemIds.length === 0) return { albums: 0, cells: 0 };
  const released = await deps.lifecycle.releaseItems(tx, gameId, itemIds);
  for (const album of released)
    await deps.audit.record(tx, {
      object: { kind: "ALBUM", id: album.album_id, name: album.album_name },
      action: "ALBUM_SET_CELLS",
      before: { cells: album.cells },
      after: { cells: album.cells.map((c) => ({ cell_id: c.cell_id, item_id: null })), reason },
    });
  return { albums: released.length, cells: released.reduce((n, a) => n + a.cells.length, 0) };
}
