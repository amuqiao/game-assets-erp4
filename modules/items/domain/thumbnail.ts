// The thumbnail rule (ADR-0024 §4): an item whose content is an image is its own thumbnail; otherwise the nearest image
// up its source chain. Ties are broken by (level, role declaration order, position), compared hop by hop from the item,
// so the choice is stable; no image anywhere means none (the client shows its default).

/** One hop from an item to one of its sources: the role's index in its product's declaration, and the position. */
export interface Hop {
  /** -1 when the code no longer declares the role: such hops sort after declared ones, then by role name. */
  readonly role_index: number;
  readonly role: string;
  readonly position: number;
}

/** An image reachable from the item: the hops from the item to it (none when the item itself is an image). */
export interface ImageCandidate {
  readonly item_id: string;
  readonly hops: readonly Hop[];
}

function compareHop(a: Hop, b: Hop): number {
  const rank = (h: Hop) => (h.role_index < 0 ? Number.MAX_SAFE_INTEGER : h.role_index);
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  if (a.role !== b.role) return a.role < b.role ? -1 : 1;
  return a.position - b.position;
}

export function compareCandidates(a: ImageCandidate, b: ImageCandidate): number {
  if (a.hops.length !== b.hops.length) return a.hops.length - b.hops.length;
  for (let i = 0; i < a.hops.length; i += 1) {
    const order = compareHop(a.hops[i] as Hop, b.hops[i] as Hop);
    if (order !== 0) return order;
  }
  return 0;
}

/** The chosen image's item id, or null when there is no candidate. */
export function pickThumbnail(candidates: readonly ImageCandidate[]): string | null {
  const [first] = [...candidates].sort(compareCandidates);
  return first?.item_id ?? null;
}

export function isImage(mediaType: string): boolean {
  return mediaType.startsWith("image/");
}
