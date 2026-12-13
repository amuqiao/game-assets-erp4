// A8 (ADR-0026 §2): only a full draft (at least one cell, every cell holding an item) is published; revision +1. The
// cells are read under the album row lock, so a concurrent `:set-cells` is either wholly before or wholly after.
import type { Tx } from "@erp4/platform";
import { publishRefusal } from "../../domain/rules.ts";
import { type AlbumsDeps, albumRef, auditHead, lockForWrite, refusalError } from "../deps.ts";
import type { AlbumRecord } from "../ports.ts";
import { publishChecks } from "../spec.ts";

export async function publishAlbum(
  tx: Tx,
  deps: AlbumsDeps,
  gameId: string,
  albumId: string,
  ifMatch: string | undefined,
): Promise<AlbumRecord> {
  const album = await lockForWrite(tx, deps, gameId, albumId, ifMatch);
  const [slots, cells] = [await deps.store.slots(tx, album.id), await deps.store.cells(tx, album.id)];
  const checks = await publishChecks(tx, deps, album, slots, cells);
  const refusal = publishRefusal({ state: album.state, deleted: false }, cells, checks);
  if (refusal !== null) throw refusalError(refusal);
  const published = await deps.store.update(tx, album.id, { state: "PUBLISHED", published: true });
  await deps.audit.record(tx, {
    object: albumRef(published),
    action: "ALBUM_PUBLISH",
    before: auditHead(album),
    after: auditHead(published),
  });
  return published;
}
