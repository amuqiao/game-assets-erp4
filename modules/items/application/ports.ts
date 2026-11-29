// Ports of the items module: the stores infrastructure implements (SQL lives there only) and the shapes they exchange.
import type { BlobRef, Tx } from "@erp4/platform";
import type { AliveItem, FrozenGrade } from "../contract/index.ts";
import type { ResolvedCondition, ResolvedGrade } from "../domain/conditions.ts";
import type { AttributeSpec } from "../domain/products.ts";
import type { StoredLink } from "../domain/sources.ts";

/** An item row as the application reads it. */
export interface ItemRecord {
  readonly id: string;
  readonly game_id: string;
  readonly product_id: string;
  readonly attributes: Readonly<Record<string, unknown>>;
  readonly content: BlobRef;
  readonly report: BlobRef | null;
  readonly grade: string;
  readonly recommended: boolean;
  readonly producer_job_id: string | null;
  readonly import_key: string | null;
  readonly created_at: Date;
  readonly deleted_at: Date | null;
}

export interface SourceRecord {
  readonly item_id: string;
  readonly role: string;
  readonly position: number;
  readonly source_item_id: string;
}

/** An item to insert; its grade is computed in the same transaction right after. */
export interface NewItemRow {
  readonly id: string;
  readonly game_id: string;
  readonly product_id: string;
  readonly attributes: Readonly<Record<string, unknown>>;
  readonly content: BlobRef;
  readonly report: BlobRef | null;
  readonly recommended: boolean;
  readonly producer_job_id: string | null;
  readonly import_key: string | null;
}

/** One ordering key of a list; `id` is always appended last as the tie-breaker. */
export type OrderKey =
  | { readonly kind: "created_at" | "recommended"; readonly desc: boolean }
  | { readonly kind: "title"; readonly title_attribute: string; readonly desc: boolean }
  | { readonly kind: "attribute"; readonly attribute: AttributeSpec; readonly desc: boolean };

/** The filters of an item list or count, validated and resolved. */
export interface ItemFilter {
  readonly game_id: string;
  /** Read these ids (deleted items included); already narrowed to well-formed ids. */
  readonly ids?: readonly string[];
  readonly product_id?: string;
  readonly grades?: readonly string[];
  readonly recommended?: boolean;
  readonly producer_job_ids?: readonly string[];
  readonly source_item_id?: string;
  readonly conditions: readonly ResolvedCondition[];
  /** Name search: the title attribute per product it may match, and whether the text can be an id suffix. */
  readonly q?: {
    readonly text: string;
    readonly titles: readonly { readonly product_id: string; readonly title_attribute: string }[];
    readonly id_suffix: boolean;
  };
  readonly created_from?: Date;
  readonly created_to?: Date;
  readonly include_deleted: boolean;
  /** Leave these ids out (album candidates: the items already in the album); counted totals leave them out too. */
  readonly exclude?: readonly string[];
}

export interface SearchPlan {
  readonly filter: ItemFilter;
  readonly order: readonly OrderKey[];
  readonly offset: number;
  readonly limit: number;
}

/** An image reachable from `root`: the hops (product of the item left, role, position) from the root to it. */
export interface ImageCandidateRow {
  readonly root: string;
  readonly item_id: string;
  readonly hops: readonly { readonly product_id: string; readonly role: string; readonly position: number }[];
}

export interface ItemStore {
  /** Live (not deleted) items among `ids` in the game, without locking. */
  findLive(tx: Tx, gameId: string, ids: readonly string[]): Promise<ReadonlyMap<string, { product_id: string }>>;
  lockAlive(tx: Tx, gameId: string, ids: readonly string[]): Promise<AliveItem[]>;
  insert(tx: Tx, rows: readonly NewItemRow[], links: readonly (StoredLink & { item_id: string })[]): Promise<void>;
  /** Grades the given items with the ladder (one UPDATE … CASE) and returns each one's grade. */
  grade(tx: Tx, ids: readonly string[], grades: readonly ResolvedGrade[]): Promise<ReadonlyMap<string, string>>;
  /** Regrades every item of the product, deleted ones too, in one statement; returns how many rows it touched. */
  regradeProduct(tx: Tx, gameId: string, productId: string, grades: readonly ResolvedGrade[]): Promise<number>;
  /** `(CASE …) = target` for each of `ids`. */
  match(
    tx: Tx,
    gameId: string,
    ids: readonly string[],
    grades: readonly ResolvedGrade[],
    target: string,
  ): Promise<ReadonlyMap<string, boolean>>;
  /** Items by id in the game, deleted ones included (any order). */
  records(tx: Tx, gameId: string, ids: readonly string[]): Promise<ItemRecord[]>;
  /** Serialises imports of one key until the transaction ends. */
  lockImportKey(tx: Tx, gameId: string, importKey: string): Promise<void>;
  byImportKey(tx: Tx, gameId: string, importKey: string): Promise<ItemRecord | undefined>;
  /** Direct sources of the items. */
  sourcesOf(tx: Tx, ids: readonly string[]): Promise<SourceRecord[]>;
  /** Every source link up the chain from `id` (itself included as the first item), unbounded. */
  lineage(tx: Tx, id: string): Promise<SourceRecord[]>;
  search(tx: Tx, plan: SearchPlan): Promise<{ rows: ItemRecord[]; total: number }>;
  /** The first `limit` items of the filter in `order`, without counting (allocation candidates). */
  pick(tx: Tx, filter: ItemFilter, order: readonly OrderKey[], limit: number): Promise<ItemRecord[]>;
  count(tx: Tx, filter: ItemFilter, groupBy: "PRODUCT" | "GRADE"): Promise<{ key: string; count: number }[]>;
  /** Images reachable from each root (itself, or up through non-image sources), one query for the batch. */
  imageCandidates(tx: Tx, roots: readonly string[]): Promise<ImageCandidateRow[]>;
  /** Which of `ids` are sources of some live item (the items module's own holders). */
  withLiveDerived(tx: Tx, ids: readonly string[]): Promise<ReadonlySet<string>>;
}

/** A product's ladder row. */
export interface LadderRow {
  readonly game_id: string;
  readonly product_id: string;
  readonly source: "CODE" | "NONE";
  readonly grades: readonly FrozenGrade[];
  readonly digest: string;
  readonly revision: number;
}

export interface LadderStore {
  /** Inserts the rows that do not exist yet (concurrent starts insert once); returns the ones it created. */
  insertMissing(tx: Tx, rows: readonly Omit<LadderRow, "revision">[]): Promise<Omit<LadderRow, "revision">[]>;
  read(tx: Tx, gameId: string, productId: string): Promise<LadderRow | undefined>;
  lockShare(tx: Tx, gameId: string, productId: string): Promise<LadderRow | undefined>;
  lockUpdate(tx: Tx, gameId: string, productId: string): Promise<LadderRow | undefined>;
  /** Writes new rules and bumps the revision. */
  rewrite(tx: Tx, row: Omit<LadderRow, "revision">): Promise<void>;
}

export interface BlobLedger {
  register(tx: Tx, sha256: string, sizeBytes: number): Promise<void>;
  /** Marks the files referenced; returns the digests that have no ledger row (reclaimed meanwhile). */
  markReferenced(tx: Tx, sha256s: readonly string[]): Promise<string[]>;
  /** Locks rows unreferenced since before `cutoff` (skipping locked ones), up to `limit`. */
  lockExpired(tx: Tx, cutoff: Date, limit: number): Promise<string[]>;
  remove(tx: Tx, sha256s: readonly string[]): Promise<void>;
}

/** What one read of the product's stock gives (infrastructure `stock-query.ts`, M5 2A). */
export interface StockFacts {
  /** The grade ids of the ladder in effect; null when the product has no ladder row. */
  readonly grades: readonly string[] | null;
  /** The runtime ladder no longer fits the code: the product's items are PENDING. */
  readonly invalid: boolean;
  /** Items not deleted (exactly `grade` when given). */
  readonly stock: number;
  /** Some item not deleted is PENDING. */
  readonly pending: boolean;
}

export interface StockReader {
  read(tx: Tx, gameId: string, productId: string, grade: string | undefined): Promise<StockFacts>;
}
