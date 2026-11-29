// The unified trash (T1–T3; ADR-0020 §2–§3) over the kinds other modules register, in the caller's transaction.
// - T1: each kind gives its first `page × page_size` deleted objects and its count; merged by deletion time.
// - T2 / T3: one transaction. First every kind's `order` is called in restore order (`restoreAfter`) whatever the
//   action: it locks what the batch touches in the platform lock order (ladder rows → items → album rows → cells) and
//   ranks the kind's entries. Then the entries run, each in its own savepoint — restore in restore order, purge in the
//   reverse — so a source restored earlier in the batch is visible to what follows, and a failed entry rolls back
//   alone. One outcome per requested entry, in request order.
import {
  eachInSavepoint,
  type ItemOutcome,
  type Page,
  pageResult,
  type TrashEntry,
  type TrashKind,
  type TrashKinds,
  type TrashRestoreOutput,
  type Tx,
} from "@erp4/platform";
import { TRASH_KINDS, type TrashKindName } from "../contract/schemas.ts";
import { mergePage, restoreOrder, runOrder } from "../domain/order.ts";

/** An entry as T1 answers it. */
export interface TrashEntryView extends Omit<TrashEntry, "kind" | "deleted_at"> {
  readonly kind: TrashKindName;
  readonly deleted_at: string;
}

function viewOf(entry: TrashEntry): TrashEntryView {
  const kind = TRASH_KINDS.find((k) => k === entry.kind);
  if (kind === undefined) throw new Error(`Trash kind ${entry.kind} is registered but not in the contract's TrashKind`);
  return { ...entry, kind, deleted_at: entry.deleted_at.toISOString() };
}

export interface TrashQuery {
  readonly kinds?: readonly string[];
  readonly q?: string;
  readonly deleted_at_from?: Date;
  readonly deleted_at_to?: Date;
  readonly order: "deleted_at" | "-deleted_at";
  readonly page: number;
  readonly page_size: number;
}

export interface TrashBatchEntry {
  readonly kind: string;
  readonly id: string;
  readonly deletion_generation: number;
}

function kindOf(kinds: TrashKinds, name: string): TrashKind {
  const kind = kinds.get(name);
  if (kind === undefined) throw new Error(`Trash kind ${name} is in the contract but no module registers it`);
  return kind;
}

export async function listTrash(
  tx: Tx,
  kinds: TrashKinds,
  gameId: string,
  query: TrashQuery,
): Promise<Page<TrashEntryView>> {
  const asked = query.kinds === undefined ? kinds.all() : [...new Set(query.kinds)].map((name) => kindOf(kinds, name));
  const limit = query.page * query.page_size;
  const lists: (readonly TrashEntry[])[] = [];
  let total = 0;
  for (const kind of asked) {
    const listed = await kind.list(tx, {
      game_id: gameId,
      ...(query.q === undefined ? {} : { q: query.q }),
      ...(query.deleted_at_from === undefined ? {} : { deleted_at_from: query.deleted_at_from }),
      ...(query.deleted_at_to === undefined ? {} : { deleted_at_to: query.deleted_at_to }),
      order: query.order,
      limit,
    });
    lists.push(listed.entries);
    total += listed.total;
  }
  return pageResult(mergePage(lists, query.order, query.page, query.page_size).map(viewOf), total, query);
}

async function runBatch<T>(
  tx: Tx,
  kinds: TrashKinds,
  gameId: string,
  entries: readonly TrashBatchEntry[],
  action: "RESTORE" | "PURGE",
  work: (kind: TrashKind, entry: TrashBatchEntry) => Promise<T>,
): Promise<ItemOutcome<T>[]> {
  const ordered = restoreOrder(kinds.all());
  const ranked = new Map<string, readonly string[]>();
  for (const kind of ordered) {
    const ids = [...new Set(entries.filter((e) => e.kind === kind.kind).map((e) => e.id))];
    if (ids.length > 0) ranked.set(kind.kind, await kind.order(tx, gameId, ids, action));
  }
  for (const entry of entries) kindOf(kinds, entry.kind);
  const names = ordered.map((k) => k.kind);
  const positions = runOrder(entries, action === "RESTORE" ? names : [...names].reverse(), ranked);
  const outcomes = await eachInSavepoint(tx, positions, (position) => {
    const entry = entries[position] as TrashBatchEntry;
    return work(kindOf(kinds, entry.kind), entry);
  });
  const byPosition = new Map(positions.map((position, index) => [position, outcomes[index] as ItemOutcome<T>]));
  return entries.map((_, index) => byPosition.get(index) as ItemOutcome<T>);
}

/** T2: one outcome per entry; a success carries the kind's output (an album's `cleared_cells`) or none. */
export async function restoreEntries(
  tx: Tx,
  kinds: TrashKinds,
  gameId: string,
  entries: readonly TrashBatchEntry[],
): Promise<ItemOutcome<TrashRestoreOutput | undefined>[]> {
  return runBatch(tx, kinds, gameId, entries, "RESTORE", async (kind, entry) => {
    const output = await kind.restore(tx, gameId, { id: entry.id, deletion_generation: entry.deletion_generation });
    return output ?? undefined;
  });
}

/** T3: one outcome per entry. */
export async function purgeEntries(
  tx: Tx,
  kinds: TrashKinds,
  gameId: string,
  entries: readonly TrashBatchEntry[],
): Promise<ItemOutcome<undefined>[]> {
  return runBatch(tx, kinds, gameId, entries, "PURGE", async (kind, entry) => {
    await kind.purge(tx, gameId, { id: entry.id, deletion_generation: entry.deletion_generation });
    return undefined;
  });
}
