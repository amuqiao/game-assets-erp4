// The port of the product lifecycle (ADR-0043 §5) over the album tables.
import type { Tx } from "@erp4/platform";

export interface ProductLifecycleStore {
  /** Published albums (deleted ones included) that have cells of the product. */
  publishedWith(tx: Tx, gameId: string, productId: string): Promise<{ id: string; name: string }[]>;
  /**
   * Unpublished albums' cells of the product are removed, and the slots left without any cell; the albums are locked
   * FOR UPDATE in id order first and get revision +1.
   */
  removeProduct(tx: Tx, gameId: string, productId: string): Promise<{ albums: number; cells: number; slots: number }>;
  /**
   * Empties the cells of unpublished albums (the trash included) that hold any of these items: the albums are locked
   * FOR UPDATE in id order first and get revision +1. Returns each album with the cells emptied.
   */
  releaseItems(
    tx: Tx,
    gameId: string,
    itemIds: readonly string[],
  ): Promise<{ album_id: string; album_name: string; cells: { cell_id: string; item_id: string }[] }[]>;
  /** Unpublished albums' cells move to another product id; the albums get revision +1. */
  renameProduct(tx: Tx, gameId: string, from: string, to: string): Promise<{ albums: number; cells: number }>;
}
