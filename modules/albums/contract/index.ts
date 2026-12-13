// Public contract of the albums module (pure declarations): its id, enums, limits and resource schemas. The service
// other modules call (trash restores and purges albums, M5) is declared when it has a caller.
import type { ObjectRef, Tx } from "@erp4/platform";

export const ALBUMS_MODULE_ID = "albums";

/** What other modules ask of albums: the product lifecycle (ADR-0043 §5). Every call runs in the caller's transaction. */
export interface AlbumsService {
  /** Published albums (deleted ones included) with cells of the product: they block its deletion or rename. */
  publishedHolders(tx: Tx, gameId: string, productId: string): Promise<ObjectRef[]>;
  /** A deleted product leaves the unpublished albums: its cells go, and the slots left without cells. */
  removeProduct(tx: Tx, gameId: string, productId: string): Promise<{ albums: number; cells: number; slots: number }>;
  /**
   * Items leaving for the trash: their cells in unpublished albums are emptied and audited with `reason`
   * (a cell stays, without an item), so the move does not fail on them as holders.
   */
  releaseItems(
    tx: Tx,
    gameId: string,
    itemIds: readonly string[],
    reason: string,
  ): Promise<{ albums: number; cells: number }>;
  /** A renamed product: unpublished albums' cells move to the new id. */
  renameProduct(
    tx: Tx,
    gameId: string,
    rename: { from: string; to: string },
  ): Promise<{ albums: number; cells: number }>;
}

export { ALBUMS_ERRORS, type AlbumsErrorCode } from "./errors.ts";
export {
  ALBUM_LIMITS,
  ALBUM_STATES,
  Album,
  AlbumCells,
  AlbumFill,
  AlbumRow,
  type AlbumState,
  AlbumStateSchema,
  AllocationModeSchema,
  AllocationResult,
  Allocator,
  Cell,
  EmptyReason,
  Exporter,
  Placement,
  RemovedCell,
  Slot,
  SlotRequirement,
} from "./schemas.ts";
