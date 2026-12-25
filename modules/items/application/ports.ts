// Ports of the items module: the stores infrastructure implements (SQL lives there only) and the shapes they exchange.
import type { BlobRef, Tx } from "@erp4/platform";
import type { AliveItem, FrozenGrade, RankableItem } from "../contract/index.ts";
import type { ModelRenderStore } from "../contract/model-renders.ts";
import type { ResolvedCondition, ResolvedGrade } from "../domain/conditions.ts";
import type { AttributeSpec } from "../domain/products.ts";
import type { StoredLink } from "../domain/sources.ts";

/** An item row as the application reads it. */
export interface ItemRecord {
  readonly review_status: "PENDING" | "APPROVED" | "REJECTED" | "REFERENCE";
  readonly review_revision: number;
  readonly review_note: string | null;
  readonly review_tags: readonly string[];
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
  readonly review_status: "PENDING" | "REFERENCE";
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
  /** 按档位在阶梯里的位置；`desc` 是高档在前，未分档与待分档总在最后。 */
  | { readonly kind: "grade"; readonly desc: boolean }
  | { readonly kind: "attribute"; readonly attribute: AttributeSpec; readonly desc: boolean }
  /** Items whose string attribute equals `value` first (a preference, not a filter). */
  | { readonly kind: "match"; readonly attribute: string; readonly value: string; readonly desc: true };

/** The filters of an item list or count, validated and resolved. */
export interface ItemFilter {
  readonly review?: {
    readonly required_products: readonly string[];
    readonly status: "PENDING" | "APPROVED" | "REJECTED" | "REFERENCE" | "INVENTORY";
  };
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

export interface ItemStore extends ModelRenderStore {
  lockForReview(tx: Tx, gameId: string, id: string): Promise<ItemRecord | undefined>;
  saveReview(
    tx: Tx,
    gameId: string,
    id: string,
    review: { status: "APPROVED" | "REJECTED"; revision: number; note: string | null; tags: readonly string[] },
  ): Promise<void>;
  /** Live (not deleted) items among `ids` in the game, without locking. */
  findLive(tx: Tx, gameId: string, ids: readonly string[]): Promise<ReadonlyMap<string, { product_id: string }>>;
  lockAlive(tx: Tx, gameId: string, ids: readonly string[]): Promise<AliveItem[]>;
  lockForRanking(tx: Tx, gameId: string, ids: readonly string[]): Promise<RankableItem[]>;
  markRecommended(tx: Tx, gameId: string, ids: readonly string[]): Promise<void>;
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
  /** 先满足条件并排除已用来源，每个来源只读最优件，最后截取 limit。 */
  pickDistinctSource(
    tx: Tx,
    filter: ItemFilter,
    order: readonly OrderKey[],
    limit: number,
    role: string,
    latestByContent?: readonly string[],
  ): Promise<(ItemRecord & { source_item_id: string })[]>;
  count(tx: Tx, filter: ItemFilter, groupBy: "PRODUCT" | "GRADE"): Promise<{ key: string; count: number }[]>;
  /** Images reachable from each root (itself, or up through non-image sources), one query for the batch. */
  imageCandidates(tx: Tx, roots: readonly string[]): Promise<ImageCandidateRow[]>;
  /** 已核验的离线烘焙记录绑定的原图件，允许多个模型复用同一张图。 */
  bakeOutputs(
    tx: Tx,
    game: string,
    ids: readonly string[],
  ): Promise<{ item: string; output: Readonly<Record<string, unknown>> }[]>;
  bakedOriginals(tx: Tx, ids: readonly string[]): Promise<{ model_id: string; item_id: string }[]>;
  /** Which of `ids` are sources of some live item (the items module's own holders). */
  withLiveDerived(tx: Tx, ids: readonly string[]): Promise<ReadonlySet<string>>;
}

/** The rules the code asks for: its default ladder (`CODE`) or none (`NONE`), with their digest. */
export interface CodeLadder {
  readonly game_id: string;
  readonly product_id: string;
  readonly source: "CODE" | "NONE";
  readonly grades: readonly FrozenGrade[];
  readonly digest: string;
}

/** A product's ladder row. */
export interface LadderRow {
  readonly game_id: string;
  readonly product_id: string;
  readonly source: "CODE" | "RUNTIME" | "NONE";
  /** The rules in effect, highest first. */
  readonly grades: readonly FrozenGrade[];
  /** Digest of `{ source, grades }` in effect. */
  readonly digest: string;
  /** Digest of the code default as last synced (ADR-0023 §4): start-up compares it, the ETag covers it. */
  readonly code_digest: string;
  /** A runtime ladder the code no longer fits: the product's items are PENDING. */
  readonly invalid: boolean;
  readonly revision: number;
  /** The last runtime save or reset. */
  readonly updated_at: Date | null;
}

/** The rules a runtime save or a reset writes. */
export interface LadderWrite {
  readonly game_id: string;
  readonly product_id: string;
  readonly source: "CODE" | "RUNTIME" | "NONE";
  readonly grades: readonly FrozenGrade[];
  readonly digest: string;
}

export interface LadderListFilter {
  readonly game_id: string;
  readonly product_ids?: readonly string[];
  readonly sources?: readonly LadderRow["source"][];
  readonly offset: number;
  readonly limit: number;
}

export interface LadderStore {
  /** Inserts the rows that do not exist yet (concurrent starts insert once); returns the ones it created. */
  insertMissing(tx: Tx, rows: readonly CodeLadder[]): Promise<CodeLadder[]>;
  read(tx: Tx, gameId: string, productId: string): Promise<LadderRow | undefined>;
  lockShare(tx: Tx, gameId: string, productId: string): Promise<LadderRow | undefined>;
  lockUpdate(tx: Tx, gameId: string, productId: string): Promise<LadderRow | undefined>;
  /** Start-up: the code default is in effect (code digest the same, valid); bumps the revision. */
  rewrite(tx: Tx, row: CodeLadder): Promise<void>;
  /** Start-up under a runtime ladder: the code default's new digest and whether the runtime rules still fit. */
  syncRuntime(
    tx: Tx,
    gameId: string,
    productId: string,
    state: { readonly code_digest: string; readonly invalid: boolean },
  ): Promise<void>;
  /** A runtime save or reset: new rules, valid, `updated_at` now, revision bumped; the row as written. */
  write(tx: Tx, row: LadderWrite): Promise<LadderRow>;
  /** The game's rows by product id, with the total the filter matches. */
  list(tx: Tx, filter: LadderListFilter): Promise<{ rows: LadderRow[]; total: number }>;
  /** Tombstoned grade ids by product (sorted). */
  tombstones(tx: Tx, gameId: string, productIds: readonly string[]): Promise<ReadonlyMap<string, readonly string[]>>;
  /** Adds tombstones (ids already buried stay as they were). */
  bury(tx: Tx, gameId: string, productId: string, gradeIds: readonly string[]): Promise<void>;
  /**
   * The preview's one statement (ADR-0023 §4): the live items of the product judged under `grades` once, counted by
   * `(stored grade, new grade)`, and the first `sampleLimit` items whose grade changes (newest first).
   */
  preview(
    tx: Tx,
    gameId: string,
    productId: string,
    grades: readonly ResolvedGrade[],
    sampleLimit: number,
  ): Promise<{
    pairs: { before: string; after: string; count: number }[];
    samples: { id: string; before: string; after: string }[];
  }>;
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
  read(
    tx: Tx,
    gameId: string,
    productId: string,
    grade: string | undefined,
    reviewRequired?: boolean,
  ): Promise<StockFacts>;
}

/** One ZIP entry before packing. */
export interface PackEntry {
  readonly path: string;
  readonly bytes: Uint8Array;
  readonly level: 0 | 6;
}

/** What the execution writes through (`ctx.writeFile`), packs with (the thread pool) and is aborted by (`ctx.signal`). */
export interface ExportIo {
  readonly writeFile: (
    name: string,
    mediaType: string,
    bytes: Uint8Array,
  ) => Promise<{ name: string; media_type: string; size_bytes: number }>;
  readonly zip: (entries: readonly PackEntry[]) => Promise<Uint8Array>;
  readonly signal: AbortSignal;
}

/** 按对象键读取文件字节，缺失时返回 null。 */
export type ReadExportObject = (key: string) => Promise<Uint8Array | null>;
