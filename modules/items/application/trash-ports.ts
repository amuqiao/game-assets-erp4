// The port of deletion and the trash (ADR-0020; M5 2B): what deleting, restoring and purging items read and write, kept
// apart from the item store so the M5 blocks touch separate files (infrastructure/trash-store.ts implements it).
import type { Tx } from "@erp4/platform";

/** An item row as deletion and the trash see it, deleted ones included. */
export interface TrashItemRecord {
  readonly id: string;
  readonly product_id: string;
  readonly attributes: Readonly<Record<string, unknown>>;
  readonly grade: string;
  readonly content_sha256: string;
  readonly report_sha256: string | null;
  readonly deleted_at: Date | null;
  readonly deletion_generation: number;
}

/** An item made from one of the asked ids, with what its title needs. */
export interface DerivedRecord {
  readonly source_item_id: string;
  readonly id: string;
  readonly product_id: string;
  readonly attributes: Readonly<Record<string, unknown>>;
}

export interface TrashListFilter {
  readonly game_id: string;
  /** Title contains (per product, its title attribute), or an id suffix of at least 6 hex characters. */
  readonly q?: {
    readonly text: string;
    readonly titles: readonly { readonly product_id: string; readonly title_attribute: string }[];
    readonly id_suffix: boolean;
  };
  readonly deleted_from?: Date;
  readonly deleted_to?: Date;
  readonly order: "deleted_at" | "-deleted_at";
  readonly limit: number;
}

export interface ItemTrashStore {
  /** The game's items among `ids`, deleted ones included, locked FOR UPDATE in id order (malformed ids name none). */
  lock(tx: Tx, gameId: string, ids: readonly string[]): Promise<TrashItemRecord[]>;
  /** The same rows without locking. */
  read(tx: Tx, gameId: string, ids: readonly string[]): Promise<TrashItemRecord[]>;
  /** Live items made directly from any of `ids`. */
  liveDerived(tx: Tx, ids: readonly string[]): Promise<DerivedRecord[]>;
  /** Every item made from `ids`, directly or further down the chain, deleted ones included (`ids` themselves not). */
  descendants(tx: Tx, gameId: string, ids: readonly string[]): Promise<{ id: string; product_id: string }[]>;
  /** For each of `ids`, its direct sources that are in the trash (their row exists, deleted). */
  sourcesInTrash(tx: Tx, ids: readonly string[]): Promise<ReadonlyMap<string, readonly string[]>>;
  /** For each of `ids`, its direct sources that were purged (no row any more), with the role they fill. */
  purgedSources(
    tx: Tx,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, readonly { role: string; source_item_id: string }[]>>;
  /** Soft deletion: `deleted_at` = now, generation +1; returns the new row. */
  markDeleted(tx: Tx, id: string): Promise<TrashItemRecord>;
  /** Back to the library: `deleted_at` cleared (the generation stays); returns the new row. */
  markRestored(tx: Tx, id: string): Promise<TrashItemRecord>;
  /** Deletes the row (its own source links go with it; links naming it as a source stay, ADR-0024). */
  remove(tx: Tx, id: string): Promise<void>;
  /** Marks the files no item row references any more as unreferenced since now (ADR-0018 §4: reclaimed later). */
  unreference(tx: Tx, sha256s: readonly string[]): Promise<void>;
  /** Deleted items of the game matching the filter: the first `limit` in order, and how many match. */
  listDeleted(tx: Tx, filter: TrashListFilter): Promise<{ rows: TrashItemRecord[]; total: number }>;
}
