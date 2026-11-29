// The album trash kind's use cases (ADR-0020 §2–§3, ADR-0026 §2; M5 2B), in the caller's transaction.
// - order: restore locks the items in the batch's cells (`items.lockAlive`, FOR SHARE by id) and then the album rows
//   FOR UPDATE by id — the platform lock order (ladder rows → items → album rows → cells), as every cell write does;
//   purge locks the album rows. Albums do not depend on each other: the request order stands.
// - restore: the cells whose item is not in the library (deleted, or purged) are cleared and listed (`cleared_cells`),
//   items restored earlier in the same batch count as back; a published album comes back as a draft; revision +1.
// - purge: the rows go (cells, slots, album). An album Job still running reads no row and fails with ALBUM_DELETED.
import {
  AppError,
  type TrashEntry,
  type TrashListQuery,
  type TrashRestoreOutput,
  type TrashTarget,
  type Tx,
} from "@erp4/platform";
import { type AlbumsDeps, albumRef, auditHead, notFound, requireGame } from "./deps.ts";
import type { AlbumRecord } from "./ports.ts";

/** An album row with its deletion generation (only deletion and the trash read it). */
export interface TrashAlbumRecord extends AlbumRecord {
  readonly deletion_generation: number;
}

export interface TrashAlbumRow {
  readonly id: string;
  readonly name: string;
  readonly deleted_at: Date;
  readonly deletion_generation: number;
  /** The item of the first filled cell in album order. */
  readonly cover_item_id: string | null;
}

/** The store of the album trash (infrastructure/trash-store.ts). */
export interface AlbumTrashStore {
  /** The game's albums among `ids` (deleted ones included) locked FOR UPDATE in id order; malformed ids name none. */
  lock(tx: Tx, gameId: string, ids: readonly string[]): Promise<TrashAlbumRecord[]>;
  /** One album of the game with its generation, no lock. */
  find(tx: Tx, gameId: string, albumId: string): Promise<TrashAlbumRecord | undefined>;
  /** Distinct items placed in any of the albums. */
  placedItems(tx: Tx, albumIds: readonly string[]): Promise<string[]>;
  /** Back from the trash: `deleted_at` cleared, a draft (unpublished), revision +1, `updated_at` = now. */
  restore(tx: Tx, albumId: string): Promise<TrashAlbumRecord>;
  /** Deletes the album with its slots and cells. */
  remove(tx: Tx, albumId: string): Promise<void>;
  /** Deleted albums of the game: the first `limit` in order, and how many match. */
  listDeleted(
    tx: Tx,
    filter: {
      readonly game_id: string;
      readonly q?: string;
      readonly deleted_from?: Date;
      readonly deleted_to?: Date;
      readonly order: "deleted_at" | "-deleted_at";
      readonly limit: number;
    },
  ): Promise<{ rows: TrashAlbumRow[]; total: number }>;
}

export interface AlbumTrashDeps extends AlbumsDeps {
  readonly trash: AlbumTrashStore;
}

export async function listDeletedAlbums(
  tx: Tx,
  deps: AlbumTrashDeps,
  query: TrashListQuery,
): Promise<{ entries: TrashEntry[]; total: number }> {
  requireGame(deps, query.game_id);
  const { rows, total } = await deps.trash.listDeleted(tx, {
    game_id: query.game_id,
    ...(query.q === undefined || query.q === "" ? {} : { q: query.q }),
    ...(query.deleted_at_from === undefined ? {} : { deleted_from: query.deleted_at_from }),
    ...(query.deleted_at_to === undefined ? {} : { deleted_to: query.deleted_at_to }),
    order: query.order,
    limit: query.limit,
  });
  const entries = rows.map(
    (row): TrashEntry => ({
      kind: "ALBUM",
      id: row.id,
      title: row.name,
      thumbnail: row.cover_item_id === null ? null : { item_id: row.cover_item_id },
      deleted_at: row.deleted_at,
      deletion_generation: row.deletion_generation,
      // Nothing holds an album and its restore clears what it cannot keep: both are always possible.
      actions: { restore: { allowed: true }, purge: { allowed: true } },
    }),
  );
  return { entries, total };
}

export async function orderAlbums(
  tx: Tx,
  deps: AlbumTrashDeps,
  gameId: string,
  ids: readonly string[],
  action: "RESTORE" | "PURGE",
): Promise<readonly string[]> {
  if (action === "RESTORE") {
    const placed = await deps.trash.placedItems(tx, ids);
    await deps.items.lockAlive(tx, gameId, placed);
  }
  await deps.trash.lock(tx, gameId, ids);
  return ids;
}

/** The entry's album in the trash with the generation the caller saw: 404, TRASH_NOT_DELETED, TRASH_GENERATION_MISMATCH. */
async function deletedAlbum(
  tx: Tx,
  deps: AlbumTrashDeps,
  gameId: string,
  target: TrashTarget,
): Promise<TrashAlbumRecord> {
  const album = await deps.trash.find(tx, gameId, target.id);
  if (album === undefined) throw notFound(target.id);
  if (album.deleted_at === null) throw new AppError("TRASH_NOT_DELETED", { detail: `册 ${album.name}` });
  if (album.deletion_generation !== target.deletion_generation)
    throw new AppError("TRASH_GENERATION_MISMATCH", {
      detail: `你看到的是第 ${target.deletion_generation} 次删除，现在是第 ${album.deletion_generation} 次`,
    });
  return album;
}

export async function restoreAlbum(
  tx: Tx,
  deps: AlbumTrashDeps,
  gameId: string,
  target: TrashTarget,
): Promise<TrashRestoreOutput> {
  const album = await deletedAlbum(tx, deps, gameId, target);
  const cells = await deps.store.cells(tx, album.id);
  const placed = [...new Set(cells.flatMap((c) => (c.item_id === null ? [] : [c.item_id])))];
  const live = new Set(
    (await deps.items.facts(tx, gameId, placed)).flatMap((f) => (f.deleted_at === null ? [f.id] : [])),
  );
  const cleared = cells.flatMap((c) =>
    c.item_id === null || live.has(c.item_id) ? [] : [{ slot_id: c.slot_id, cell_id: c.id, item_id: c.item_id }],
  );
  await deps.store.setItems(
    tx,
    cleared.map((c) => ({ cell_id: c.cell_id, item_id: null })),
  );
  const restored = await deps.trash.restore(tx, album.id);
  await deps.audit.record(tx, {
    object: albumRef(album),
    action: "ALBUM_RESTORE",
    before: auditHead(album),
    after: { ...auditHead(restored), cleared_cells: cleared },
  });
  return { cleared_cells: cleared };
}

export async function purgeAlbum(tx: Tx, deps: AlbumTrashDeps, gameId: string, target: TrashTarget): Promise<void> {
  const album = await deletedAlbum(tx, deps, gameId, target);
  await deps.trash.remove(tx, album.id);
  await deps.audit.record(tx, { object: albumRef(album), action: "ALBUM_PURGE", before: auditHead(album) });
}
