// A4 (ADR-0040): rename a draft (JSON Merge Patch of `name`); revision +1.
import type { Tx } from "@erp4/platform";
import { editRefusal } from "../../domain/rules.ts";
import { type AlbumsDeps, albumRef, lockForWrite, refusalError } from "../deps.ts";
import type { AlbumRecord } from "../ports.ts";

export async function renameAlbum(
  tx: Tx,
  deps: AlbumsDeps,
  gameId: string,
  albumId: string,
  ifMatch: string | undefined,
  name: string,
): Promise<AlbumRecord> {
  const album = await lockForWrite(tx, deps, gameId, albumId, ifMatch);
  const refusal = editRefusal({ state: album.state, deleted: false });
  if (refusal !== null) throw refusalError(refusal);
  const renamed = await deps.store.update(tx, album.id, { name });
  await deps.audit.record(tx, {
    object: albumRef(renamed),
    action: "ALBUM_RENAME",
    before: { name: album.name, revision: album.revision },
    after: { name: renamed.name, revision: renamed.revision },
  });
  return renamed;
}
