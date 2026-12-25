// A10 (ADR-0026 §2): the structure and the items of an album (draft or published) as a new draft. Lock order: read the
// source's items without locking → `items.lockAlive` → the source row FOR SHARE, then check nothing moved in between:
// the same revision (structure) and no item that was not locked. If something moved, the attempt's savepoint is rolled
// back (its locks with it) and the copy starts over, so locks are never taken out of order. A cell whose item is no
// longer live (deleted meanwhile) is copied empty.

import { AppError, savepoint, type Tx } from "@erp4/platform";
import { copyRefusal } from "../../domain/rules.ts";
import { contractManifest } from "../contract-manifest.ts";
import { type AlbumsDeps, albumRef, notFound, refusalError, requireGame } from "../deps.ts";
import type { AlbumRecord } from "../ports.ts";

/** How many times the copy starts over before giving up (each retry means the source changed in a few ms). */
const ATTEMPTS = 3;
const NAME_MAX = 100;
const COPY_SUFFIX = " 副本";

class SourceMoved extends Error {}

export async function copyAlbum(
  tx: Tx,
  deps: AlbumsDeps,
  gameId: string,
  albumId: string,
  name: string | undefined,
): Promise<AlbumRecord> {
  requireGame(deps, gameId);
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    try {
      return await savepoint(tx, () => copyOnce(tx, deps, gameId, albumId, name));
    } catch (error) {
      if (!(error instanceof SourceMoved)) throw error;
    }
  }
  throw new AppError("ALBUM_CELL_CONFLICT", {
    detail: "源册在复制期间被反复修改，请重试",
    extensions: { conflicts: [] },
  });
}

async function copyOnce(
  tx: Tx,
  deps: AlbumsDeps,
  gameId: string,
  albumId: string,
  name: string | undefined,
): Promise<AlbumRecord> {
  const seen = await deps.store.find(tx, gameId, albumId);
  if (seen === undefined) throw notFound(albumId);
  const seenRefusal = copyRefusal({ state: seen.state, deleted: seen.deleted_at !== null });
  if (seenRefusal !== null) throw refusalError(seenRefusal);
  const seenItems = new Set(await deps.store.itemIds(tx, seen.id));
  const alive = new Set((await deps.items.lockAlive(tx, gameId, [...seenItems])).map((i) => i.id));
  await deps.items.requireApproved(tx, gameId, [...alive]);

  const source = await deps.store.lock(tx, gameId, albumId, "SHARE");
  if (source === undefined) throw notFound(albumId);
  const refusal = copyRefusal({ state: source.state, deleted: source.deleted_at !== null });
  if (refusal !== null) throw refusalError(refusal);
  if (source.revision !== seen.revision) throw new SourceMoved();
  const [slots, cells] = [await deps.store.slots(tx, source.id), await deps.store.cells(tx, source.id)];
  if (cells.some((c) => c.item_id !== null && !seenItems.has(c.item_id))) throw new SourceMoved();

  const slotIds = new Map(slots.map((s) => [s.id, deps.newId()]));
  const id = deps.newId();
  const contract_digest = source.manifest?.contract_digest;
  const pack = "copy." + id;
  const manifest = contractManifest(gameId, pack, contract_digest, slots, cells);
  const copy = await deps.store.insert(tx, {
    id,
    ...(manifest ? { manifest } : {}),
    game_id: gameId,
    name: name ?? `${source.name}${COPY_SUFFIX}`.slice(0, NAME_MAX),
    exporter: source.exporter,
    slots: slots.map((s, position) => ({
      id: slotIds.get(s.id) as string,
      name: s.name,
      position,
      spec: s.spec,
      state: s.state,
      title: s.title,
      brief: s.brief,
      target: s.target,
      part: s.part,
      variant: s.variant,
    })),
    cells: cells.map((c) => ({
      id: deps.newId(),
      slot_id: slotIds.get(c.slot_id) as string,
      product_id: c.product_id,
      item_id: c.item_id !== null && alive.has(c.item_id) ? c.item_id : null,
      ordinal: c.ordinal,
    })),
  });
  await deps.audit.record(tx, {
    object: albumRef(copy),
    action: "ALBUM_COPY",
    after: { name: copy.name, state: copy.state, revision: copy.revision, source_album_id: source.id },
  });
  return copy;
}
