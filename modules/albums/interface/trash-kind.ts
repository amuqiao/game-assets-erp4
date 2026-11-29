// The album trash kind (ADR-0020 §3, ADR-0013 §3): restored after items in the same batch (an album's cells need their
// items back first), purged before them. Restoring clears the cells whose item is not in the library and lists them
// (`cleared_cells`), turns a published album back into a draft and bumps its revision; purging deletes the rows.
import type { TrashKind } from "@erp4/platform";
import { type AlbumTrashDeps, listDeletedAlbums, orderAlbums, purgeAlbum, restoreAlbum } from "../application/trash.ts";

export function albumTrashKind(deps: AlbumTrashDeps): TrashKind {
  return {
    kind: "ALBUM",
    restoreAfter: ["ITEM"],
    list: (tx, query) => listDeletedAlbums(tx, deps, query),
    order: (tx, gameId, ids, action) => orderAlbums(tx, deps, gameId, ids, action),
    restore: (tx, gameId, target) => restoreAlbum(tx, deps, gameId, target),
    purge: (tx, gameId, target) => purgeAlbum(tx, deps, gameId, target),
  };
}
