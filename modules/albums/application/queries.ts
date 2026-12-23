// Album reads (ADR-0040 §2.5): the head (A3), the cells (A11), the list (A1), an item's placements (A18), candidates of
// a cell's product (A19), and the reference checker that tells items which albums hold them (ADR-0026 §2, plain reads,
// never locks: a lock here would close a cycle with "lock items → lock album" writers).
import type { CandidateQuery, ItemRow } from "@erp4/mod-items";
import type { Holding, Page, PageQuery, Tx } from "@erp4/platform";
import { AppError, pageOffset, pageResult } from "@erp4/platform";
import type { AlbumCells, AlbumRow, Placement } from "../contract/schemas.ts";
import { matchNameOf } from "../domain/allocation.ts";
import type { AlbumStateValue } from "../domain/rules.ts";
import { type AlbumsDeps, albumEtag, issuesError, notFound, productStatusOf, requireGame } from "./deps.ts";
import type { AlbumListFilter, AlbumRecord } from "./ports.ts";
import { slotConditions } from "./spec.ts";
import { albumCellsView, albumRowView, readAlbumView } from "./views.ts";

async function findAlbum(tx: Tx, deps: AlbumsDeps, gameId: string, albumId: string): Promise<AlbumRecord> {
  requireGame(deps, gameId);
  const album = await deps.store.find(tx, gameId, albumId);
  if (album === undefined) throw notFound(albumId);
  return album;
}

/** A3: the head and its ETag; a deleted album is readable. */
export async function getAlbum(tx: Tx, deps: AlbumsDeps, gameId: string, albumId: string) {
  const album = await findAlbum(tx, deps, gameId, albumId);
  return { view: await readAlbumView(tx, deps, album), etag: albumEtag(album) };
}

/** The head after a write in the same transaction, with its new ETag. */
export async function headOf(tx: Tx, deps: AlbumsDeps, album: AlbumRecord) {
  return { view: await readAlbumView(tx, deps, album), etag: albumEtag(album) };
}

/** A11 在同一只读快照内返回审核标识、格与操作资格。 */
export async function getAlbumCells(tx: Tx, deps: AlbumsDeps, gameId: string, albumId: string): Promise<AlbumCells> {
  await deps.store.snapshot(tx);
  return albumCellsView(tx, deps, await findAlbum(tx, deps, gameId, albumId));
}

export interface AlbumListQuery extends PageQuery {
  readonly id?: readonly string[] | undefined;
  readonly state?: readonly AlbumStateValue[] | undefined;
  readonly filled?: boolean | undefined;
  readonly q?: string | undefined;
  readonly created_at_from?: string | undefined;
  readonly created_at_to?: string | undefined;
  readonly updated_at_from?: string | undefined;
  readonly updated_at_to?: string | undefined;
  readonly sort?: readonly string[] | undefined;
}

/** A1: albums not deleted; `fill`, `cover` and the slot count computed for the page in batch. */
export async function listAlbums(
  tx: Tx,
  deps: AlbumsDeps,
  gameId: string,
  query: AlbumListQuery,
): Promise<Page<AlbumRow>> {
  requireGame(deps, gameId);
  const q = query.q?.trim();
  const filter: AlbumListFilter = {
    ...(query.id === undefined ? {} : { ids: query.id }),
    game_id: gameId,
    ...(query.state === undefined ? {} : { states: query.state }),
    ...(query.filled === undefined ? {} : { filled: query.filled }),
    ...(q === undefined || q === "" ? {} : { q }),
    ...(query.created_at_from === undefined ? {} : { created_from: new Date(query.created_at_from) }),
    ...(query.created_at_to === undefined ? {} : { created_to: new Date(query.created_at_to) }),
    ...(query.updated_at_from === undefined ? {} : { updated_from: new Date(query.updated_at_from) }),
    ...(query.updated_at_to === undefined ? {} : { updated_to: new Date(query.updated_at_to) }),
  };
  const { rows, total } = await deps.store.list(tx, {
    filter,
    sort: query.sort ?? ["-updated_at"],
    offset: pageOffset(query),
    limit: query.page_size,
  });
  return pageResult(
    rows.map((r) => albumRowView(deps.registry.errors, r)),
    total,
    query,
  );
}

/** A18: where an item is placed, in albums not deleted, by album id. */
export async function listPlacements(
  tx: Tx,
  deps: AlbumsDeps,
  gameId: string,
  query: PageQuery & { readonly item_id: string },
): Promise<Page<Placement>> {
  requireGame(deps, gameId);
  const { rows, total } = await deps.store.placements(tx, gameId, query.item_id, {
    offset: pageOffset(query),
    limit: query.page_size,
  });
  return pageResult(
    rows.map((r) => ({
      album: { kind: "ALBUM" as const, id: r.album_id, name: r.album_name },
      album_state: r.album_state,
      slot_id: r.slot_id,
      slot_index: r.slot_index,
      cell_id: r.cell_id,
      item_id: r.item_id,
    })),
    total,
    query,
  );
}

/**
 * A19 (ADR-0026 §2): live items of the query's product that are not in this album, through the items service with the
 * album's items as the exclusion set; a deactivated product has no candidates (an empty page).
 */
export async function searchAlbumCandidates(
  tx: Tx,
  deps: AlbumsDeps,
  gameId: string,
  albumId: string,
  query: CandidateQuery & { readonly slot_id?: string | undefined },
): Promise<Page<ItemRow>> {
  const album = await findAlbum(tx, deps, gameId, albumId);
  const status = await productStatusOf(tx, deps, gameId);
  if (status(query.product_id) === "FROZEN") return pageResult([], 0, query);
  const exclude = await deps.store.itemIds(tx, album.id);
  if (query.slot_id === undefined) return deps.items.searchCandidates(tx, gameId, query, exclude);

  // A slot: its conditions join the query's, and a product with a slot attribute prefers items named for the slot.
  const slots = await deps.store.slots(tx, album.id);
  const slot = slots.find((s) => s.id === query.slot_id);
  if (slot === undefined) throw new AppError("ALBUM_SLOT_NOT_FOUND", { detail: query.slot_id });
  const cells = await deps.store.cells(tx, album.id);
  if (!cells.some((c) => c.slot_id === slot.id && c.product_id === query.product_id))
    throw issuesError("VALIDATION_FAILED", [
      { path: ["product_id"], code: "NOT_ALLOWED", message: "这个册位没有该产品的格" },
    ]);
  const declared = requireGame(deps, gameId).products.find((p) => p.id === query.product_id);
  const conditions = slotConditions(requireGame(deps, gameId), query.product_id, slot.spec);
  const prefer =
    declared?.slot_attribute === undefined
      ? undefined
      : { attribute: declared.slot_attribute, value: matchNameOf(slot) };
  return deps.items.searchCandidates(
    tx,
    gameId,
    { ...query, conditions: [...(query.conditions ?? []), ...conditions] },
    exclude,
    prefer,
  );
}

/** The items reference checker: which albums (not deleted) hold each item. */
export async function albumHolders(
  tx: Tx,
  deps: Pick<AlbumsDeps, "store">,
  itemIds: readonly string[],
): Promise<Holding[]> {
  return (await deps.store.holders(tx, itemIds)).map((h) => ({
    id: h.item_id,
    holder: { kind: "ALBUM", id: h.album_id, name: h.album_name },
  }));
}
