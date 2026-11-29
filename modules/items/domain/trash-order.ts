// The order a batch of items runs in (ADR-0020 §1, §3): restoring runs sources before the items derived from them, so
// a source restored earlier in the batch counts as back in the library; deleting and purging run derived items first,
// so a derived item deleted in the same batch no longer holds its source. Only links between items of the batch
// matter; ties keep the request order.

/** A direct source link: `item_id` was made from `source_item_id`. */
export interface SourceLink {
  readonly item_id: string;
  readonly source_item_id: string;
}

/**
 * `ids` (unique) with every source before the items derived from it (Kahn's algorithm, ready items taken in request
 * order). Sources are older than what is made from them, so the links have no cycle; one would be a broken store.
 */
export function sourcesFirst(ids: readonly string[], links: readonly SourceLink[]): string[] {
  const rank = new Map(ids.map((id, index) => [id, index]));
  const waiting = new Map(ids.map((id) => [id, 0]));
  const derived = new Map<string, string[]>();
  const seen = new Set<string>();
  for (const link of links) {
    if (!rank.has(link.item_id) || !rank.has(link.source_item_id) || link.item_id === link.source_item_id) continue;
    const key = `${link.item_id}>${link.source_item_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    waiting.set(link.item_id, (waiting.get(link.item_id) ?? 0) + 1);
    derived.set(link.source_item_id, [...(derived.get(link.source_item_id) ?? []), link.item_id]);
  }
  const byRank = (a: string, b: string) => (rank.get(a) ?? 0) - (rank.get(b) ?? 0);
  const ready = ids.filter((id) => waiting.get(id) === 0);
  const ordered: string[] = [];
  while (ready.length > 0) {
    ready.sort(byRank);
    const next = ready.shift() as string;
    ordered.push(next);
    for (const child of derived.get(next) ?? []) {
      const left = (waiting.get(child) ?? 0) - 1;
      waiting.set(child, left);
      if (left === 0) ready.push(child);
    }
  }
  if (ordered.length !== ids.length) throw new Error("Item source links form a cycle");
  return ordered;
}

/** `ids` (unique) with every derived item before its sources: the reverse dependency order, ties in request order. */
export function derivedFirst(ids: readonly string[], links: readonly SourceLink[]): string[] {
  const reversed = links.map((l) => ({ item_id: l.source_item_id, source_item_id: l.item_id }));
  return sourcesFirst(ids, reversed);
}
