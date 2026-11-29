// Public contract of the albums module (pure declarations): its id, enums, limits and resource schemas. The service
// other modules call (trash restores and purges albums, M5) is declared when it has a caller.
export const ALBUMS_MODULE_ID = "albums";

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
