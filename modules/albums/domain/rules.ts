// What may be done to an album and why not (ADR-0026 §2, ADR-0040 §2.5 `actions`, ADR-0010): one function per
// operation, shared by the `actions` of the views and by the use cases that refuse the operation, so the button and
// the endpoint never disagree. A deleted album refuses everything with ALBUM_DELETED first.

export type AlbumStateValue = "DRAFT" | "PUBLISHED";

export interface AlbumFacts {
  readonly state: AlbumStateValue;
  readonly deleted: boolean;
}

/** A refusal: a registered code, and a specific reason when the code's title is not enough. */
export interface Refusal {
  readonly code: string;
  readonly reason?: string;
}

const refuse = (code: string, reason?: string): Refusal => (reason === undefined ? { code } : { code, reason });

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

/** Only a full draft is published. */
export function publishRefusal(
  album: AlbumFacts,
  cells: readonly { readonly item_id: string | null }[],
): Refusal | null {
  if (album.deleted) return refuse("ALBUM_DELETED");
  if (album.state === "PUBLISHED") return refuse("ALBUM_PUBLISHED");
  if (cells.length === 0) return refuse("ALBUM_NOT_FULL", "册没有格");
  const empty = emptyCellCount(cells);
  return empty > 0 ? refuse("ALBUM_NOT_FULL", `还有 ${empty} 格未填`) : null;
}

/** Only a published album is exported. */
export function exportRefusal(album: AlbumFacts): Refusal | null {
  if (album.deleted) return refuse("ALBUM_DELETED");
  if (album.state !== "PUBLISHED") return refuse("ALBUM_NOT_PUBLISHED");
  return null;
}
