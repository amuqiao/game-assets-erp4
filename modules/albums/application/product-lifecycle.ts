// What the product lifecycle asks of albums (ADR-0043 §5): a published album that holds a product's cells blocks the
// change (withdraw it first); deleting a product takes its slots and cells out of the unpublished albums (cells are
// not holders, the product's items leave with them); renaming moves the cells to the new product id. Unpublished
// includes the albums in the trash. Every album it touches gets a new revision.
import type { ObjectRef, Tx } from "@erp4/platform";
import type { ProductLifecycleStore } from "./lifecycle-ports.ts";

type Deps = { readonly lifecycle: ProductLifecycleStore };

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
