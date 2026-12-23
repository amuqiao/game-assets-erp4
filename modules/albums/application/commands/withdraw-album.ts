// A9 (ADR-0026 §2): a published album back to a draft; revision +1.

import type { Tx } from "@erp4/platform";
import { withdrawRefusal } from "../../domain/rules.ts";
import { type AlbumsDeps, albumRef, auditHead, lockForWrite, refusalError } from "../deps.ts";
import type { AlbumRecord } from "../ports.ts";
import { revokeRelease, unreferenceArchives } from "../release.ts";

export async function withdrawAlbum(
  tx: Tx,
  deps: AlbumsDeps,
  gameId: string,
  albumId: string,
  ifMatch: string | undefined,
): Promise<AlbumRecord> {
  const album = await lockForWrite(tx, deps, gameId, albumId, ifMatch);
  const refusal = withdrawRefusal({ state: album.state, deleted: false });
  if (refusal !== null) throw refusalError(refusal);
  const released = await revokeRelease(tx, deps, album, ifMatch, "withdraw");
  const withdrawn = await deps.store.update(tx, album.id, { state: "DRAFT", published: false });
  await unreferenceArchives(tx, deps, released);
  await deps.audit.record(tx, {
    object: albumRef(withdrawn),
    action: "ALBUM_WITHDRAW",
    before: auditHead(album),
    after: auditHead(withdrawn),
  });
  return withdrawn;
}
