// A7 (ADR-0026 §2, ADR-0020): soft deletion; revision and deletion generation +1. A deleted album refuses every write
// with ALBUM_DELETED, deleting it again included. Its items are no longer held by it.

import type { Tx } from "@erp4/platform";
import { type AlbumsDeps, albumRef, auditHead, lockForWrite } from "../deps.ts";
import { revokeRelease, unreferenceArchives } from "../release.ts";

export async function deleteAlbum(
  tx: Tx,
  deps: AlbumsDeps,
  gameId: string,
  albumId: string,
  ifMatch: string | undefined,
): Promise<void> {
  const album = await lockForWrite(tx, deps, gameId, albumId, ifMatch);
  const released = await revokeRelease(tx, deps, album, ifMatch, "trash");
  const deleted = await deps.store.update(tx, album.id, { deleted: true });
  await unreferenceArchives(tx, deps, released);
  await deps.audit.record(tx, {
    object: albumRef(album),
    action: "ALBUM_DELETE",
    before: auditHead(album),
    after: auditHead(deleted),
  });
}
