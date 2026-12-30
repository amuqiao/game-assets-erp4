// What may be done to an album and why not (ADR-0026 §2, ADR-0040 §2.5 `actions`, ADR-0010): one function per
// operation, shared by the `actions` of the views and by the use cases that refuse the operation, so the button and
// the endpoint never disagree. A deleted album refuses everything with ALBUM_DELETED first.

export type AlbumStateValue = "DRAFT" | "PUBLISHED";

export interface AlbumFacts {
  readonly state: AlbumStateValue;
  readonly deleted: boolean;
}

/** One problem located to a slot or a cell (the `problems[]` of a refusal, ADR-0040 §1.5). */
export interface LocatedProblem {
  readonly slot_index?: number;
  readonly cell_id?: string;
  readonly code: string;
  readonly message: string;
}

/** 含未采用素材的格，以及具体是哪些素材。 */
export interface UnapprovedProblem extends LocatedProblem {
  readonly unapproved_item_ids: readonly string[];
}

/** A refusal: a registered code, a specific reason when the code's title is not enough, and located problems. */
export interface Refusal {
  readonly code: string;
  readonly reason?: string;
  readonly problems?: readonly LocatedProblem[];
}

const refuse = (code: string, reason?: string, problems?: readonly LocatedProblem[]): Refusal => ({
  code,
  ...(reason === undefined ? {} : { reason }),
  ...(problems === undefined ? {} : { problems }),
});

/** Writes to a draft's content (rename, structure, cells, plans). */
export function editRefusal(album: AlbumFacts): Refusal | null {
  if (album.deleted) return refuse("ALBUM_DELETED");
  if (album.state === "PUBLISHED") return refuse("ALBUM_PUBLISHED");
  return null;
}

export function withdrawRefusal(album: AlbumFacts): Refusal | null {
  if (album.deleted) return refuse("ALBUM_DELETED");
  if (album.state !== "PUBLISHED") return refuse("ALBUM_NOT_PUBLISHED");
  return null;
}

/** Allocation needs a draft with at least one cell (the count follows from the structure, not the filling). */
export function allocateRefusal(album: AlbumFacts, cellCount: number): Refusal | null {
  return editRefusal(album) ?? (cellCount === 0 ? refuse("ALBUM_HAS_NO_CELLS") : null);
}

/** Copying and deleting are refused only for a deleted album. */
export function copyRefusal(album: AlbumFacts): Refusal | null {
  return album.deleted ? refuse("ALBUM_DELETED") : null;
}

export const deleteRefusal = copyRefusal;

/** Full = at least one cell and every cell holds an item. */
export function emptyCellCount(cells: readonly { readonly item_id: string | null }[]): number {
  return cells.filter((c) => c.item_id === null).length;
}

export function isFull(cells: readonly { readonly item_id: string | null }[]): boolean {
  return cells.length > 0 && emptyCellCount(cells) === 0;
}

/** What publishing checks besides the filling (ADR-0042 §9), judged by the use case from the slots and the items. */
export interface PublishChecks {
  readonly optionalSlotIds?: ReadonlySet<string>;
  /** Slots the manifest no longer lists. */
  readonly stale: readonly { readonly slot_index: number; readonly name: string }[];
  /** Cells whose item does not satisfy its slot's conditions. */
  readonly unmet: readonly { readonly slot_index: number; readonly cell_id: string; readonly slot_name: string }[];
  /** 格内的件或它的直接来源需要人工审核，而当前未被采用。 */
  readonly unapproved: readonly UnapprovedProblem[];
  /** Problems the delivery exporter's mappings report for the filled cells (ADR-0044 §7), located to slot and cell. */
  readonly delivery: readonly LocatedProblem[];
  /** The album's delivery exporter is no longer declared. */
  readonly exporter_missing: boolean;
}

export const NO_PUBLISH_CHECKS: PublishChecks = {
  stale: [],
  unmet: [],
  unapproved: [],
  delivery: [],
  exporter_missing: false,
};

/**
 * Only a draft with all required positions filled is published, in this order: filled → no stale slot (ALBUM_SLOTS_STALE) → every item meets its
 * slot's conditions (ALBUM_SPEC_UNMET) → every item and direct source is approved (ALBUM_ITEMS_NOT_APPROVED) → the
 * delivery mappings accept every item (ALBUM_DELIVERY_UNMET) → the delivery exporter still exists (EXPORTER_NOT_FOUND).
 */
export function publishRefusal(
  album: AlbumFacts,
  cells: readonly { readonly item_id: string | null; readonly slot_id?: string }[],
  checks: PublishChecks = NO_PUBLISH_CHECKS,
): Refusal | null {
  if (album.deleted) return refuse("ALBUM_DELETED");
  if (album.state === "PUBLISHED") return refuse("ALBUM_PUBLISHED");
  if (cells.length === 0) return refuse("ALBUM_NOT_FULL", "册没有格");
  const empty = emptyCellCount(cells.filter((c) => !c.slot_id || !checks.optionalSlotIds?.has(c.slot_id)));
  if (empty > 0) return refuse("ALBUM_NOT_FULL", `还有 ${empty} 格未填`);
  if (checks.stale.length > 0)
    return refuse(
      "ALBUM_SLOTS_STALE",
      `${checks.stale.length} 个册位已不在清单里，先移除`,
      checks.stale.map((s) => ({
        slot_index: s.slot_index,
        code: "SLOT_STALE",
        message: `册位「${s.name}」已不在清单里`,
      })),
    );
  if (checks.unmet.length > 0)
    return refuse(
      "ALBUM_SPEC_UNMET",
      `${checks.unmet.length} 格的件不满足册位的条件`,
      checks.unmet.map((c) => ({
        slot_index: c.slot_index,
        cell_id: c.cell_id,
        code: "CELL_SPEC_MISMATCH",
        message: `册位「${c.slot_name}」的格里的件不满足条件`,
      })),
    );
  if (checks.unapproved.length > 0)
    return refuse(
      "ALBUM_ITEMS_NOT_APPROVED",
      `${checks.unapproved.length} 格含未采用的素材`,
      checks.unapproved.map(({ unapproved_item_ids: _, ...problem }) => problem),
    );
  if (checks.delivery.length > 0)
    return refuse("ALBUM_DELIVERY_UNMET", `${checks.delivery.length} 处交付问题`, checks.delivery);
  return checks.exporter_missing ? refuse("EXPORTER_NOT_FOUND", "册上的导出格式已不存在") : null;
}

/** Only a published album is exported. */
export function exportRefusal(album: AlbumFacts): Refusal | null {
  if (album.deleted) return refuse("ALBUM_DELETED");
  if (album.state !== "PUBLISHED") return refuse("ALBUM_NOT_PUBLISHED");
  return null;
}
