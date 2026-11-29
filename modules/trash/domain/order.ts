// Pure rules of the unified trash (ADR-0020 §2–§3): the order kinds run in, the order a batch runs in and the merged
// page of T1.

/** What ordering needs from a kind. */
export interface KindOrder {
  readonly kind: string;
  readonly restoreAfter: readonly string[];
}

/**
 * The kinds in restore order: each after the kinds it names in `restoreAfter` (ties in registration order). Assembly
 * rejects a cycle; one here is a wiring bug. Names of kinds that are not registered are ignored.
 */
export function restoreOrder<K extends KindOrder>(kinds: readonly K[]): K[] {
  const names = new Set(kinds.map((k) => k.kind));
  const done = new Set<string>();
  const ordered: K[] = [];
  while (ordered.length < kinds.length) {
    const next = kinds.find((k) => !done.has(k.kind) && k.restoreAfter.every((a) => !names.has(a) || done.has(a)));
    if (next === undefined)
      throw new Error(`Trash kinds restore after each other in a cycle: ${[...names].join(", ")}`);
    done.add(next.kind);
    ordered.push(next);
  }
  return ordered;
}

/** One entry of a batch as requested. */
export interface BatchEntry {
  readonly kind: string;
  readonly id: string;
}

/**
 * Request positions in run order: kinds in `kindOrder`, within a kind by its rank in `ranked` (the kind's `order`;
 * ids it does not list last), ties in request order.
 */
export function runOrder(
  entries: readonly BatchEntry[],
  kindOrder: readonly string[],
  ranked: ReadonlyMap<string, readonly string[]>,
): number[] {
  const kindRank = new Map(kindOrder.map((kind, index) => [kind, index]));
  const idRank = new Map(
    [...ranked].map(([kind, ids]) => [kind, new Map(ids.map((id, index) => [id, index]))] as const),
  );
  const rankOf = (entry: BatchEntry) => {
    const ranks = idRank.get(entry.kind);
    return ranks?.get(entry.id) ?? ranks?.get(entry.id.toLowerCase()) ?? Number.MAX_SAFE_INTEGER;
  };
  return entries
    .map((_, index) => index)
    .sort((a, b) => {
      const ea = entries[a] as BatchEntry;
      const eb = entries[b] as BatchEntry;
      return (
        (kindRank.get(ea.kind) ?? kindOrder.length) - (kindRank.get(eb.kind) ?? kindOrder.length) ||
        rankOf(ea) - rankOf(eb) ||
        a - b
      );
    });
}

/** What merging needs from an entry. */
export interface Dated {
  readonly kind: string;
  readonly id: string;
  readonly deleted_at: Date;
}

/**
 * T1's page (ADR-0020 §2): each kind gave its first `page × page_size` entries in `order`; merged by deletion time
 * (ties by id, then kind, in the same direction), the page is the slice `(page − 1) × page_size` onwards.
 */
export function mergePage<E extends Dated>(
  lists: readonly (readonly E[])[],
  order: "deleted_at" | "-deleted_at",
  page: number,
  pageSize: number,
): E[] {
  const sign = order === "deleted_at" ? 1 : -1;
  const compare = (a: E, b: E) =>
    sign *
    (a.deleted_at.getTime() - b.deleted_at.getTime() ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) ||
      (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0));
  const offset = (page - 1) * pageSize;
  return lists
    .flat()
    .sort(compare)
    .slice(offset, offset + pageSize);
}
