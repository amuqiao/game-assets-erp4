// The port of the dev command `erp4 dev clear-items` (D1; M5 2E): what clearing a product reads and deletes beyond the
// trash store, kept in its own file (infrastructure/clear-store.ts implements it).
import type { Tx } from "@erp4/platform";

export interface ItemClearStore {
  /** Every item of the product, deleted ones included, in id order (no lock: the caller locks them next). */
  productItemIds(tx: Tx, gameId: string, productId: string): Promise<string[]>;
  /** Deletes the rows (their own source links go with them); returns how many were deleted. */
  removeAll(tx: Tx, ids: readonly string[]): Promise<number>;
}
