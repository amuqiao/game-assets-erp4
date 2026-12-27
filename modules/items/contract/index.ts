import type { ModelRender, PreparedBake } from "./model-renders.ts";

export type { ModelRender, RenderPreset } from "./model-renders.ts";

// Public contract of the items module (pure declarations): the shared item schemas other modules' routes reuse, and the
// items service the host injects into modules that depend on `items` (production creates items, locks inputs, freezes
// ladders and judges `matched` through it; it never reaches into items' internals).
import type { BlobRef, ObjectRef, Page, Tx } from "@erp4/platform";
import type { AttributeCheckSpec } from "@erp4/sdk";
import type { CandidateQuery, Condition, ItemRow, ItemSummary } from "./schemas.ts";

export const ITEMS_MODULE_ID = "items";

export {
  AttributeValue,
  CandidateQuery,
  Condition,
  ItemQuery,
  ItemRow,
  ItemSummary,
  itemFilters,
  SortOrder,
} from "./schemas.ts";

/** Candidates whose string attribute equals `value` come first (the slot attribute against the slot's name). */
export interface CandidatePreference {
  readonly attribute: string;
  readonly value: string;
}

/** A source of a new item: `position` is null for a single role, the order within a many-role otherwise. */
export interface ItemSourceInput {
  readonly role: string;
  readonly position: number | null;
  readonly item_id: string;
}

/** One item to create. Files are already in object storage and registered in the ledger (`registerBlob`). */
export interface NewItem {
  /** 仅生产任务可在创建时将原件声明为参考。 */
  readonly reference_only?: true;
  /** Values by the product's declaration; an optional attribute without a value is left out (never null). */
  readonly attributes: Readonly<Record<string, unknown>>;
  readonly content: BlobRef;
  readonly report: BlobRef | null;
  readonly sources: readonly ItemSourceInput[];
  readonly recommended: boolean;
}

export interface CreateItemsInput {
  readonly game_id: string;
  readonly product_id: string;
  /** The Job whose result creates them; null only for imports. */
  readonly producer_job_id: string | null;
  readonly items: readonly NewItem[];
}

/** An item `lockAlive` found (and locked FOR SHARE). */
export interface AliveItem {
  readonly id: string;
  readonly product_id: string;
}

/** An item `lockForRanking` found: alive, locked FOR NO KEY UPDATE, with its attributes (ADR-0015 §7). */
export interface RankableItem {
  readonly id: string;
  readonly attributes: Readonly<Record<string, unknown>>;
}

/** What another module may read of an existing item (deleted ones included): enough to check and read an input. */
export interface ItemFacts {
  readonly id: string;
  readonly product_id: string;
  readonly attributes: Readonly<Record<string, unknown>>;
  readonly content: BlobRef;
  readonly deleted_at: Date | null;
}

/** A grade as stored and frozen: OR across `groups`, AND within one (the `Condition` shape of ADR-0023 §3). */
export interface FrozenGrade {
  readonly id: string;
  readonly title: string;
  readonly groups: readonly (readonly Condition[])[];
}

/**
 * The rules in effect for one product at one moment, frozen into a Job's basis at admission and handed back to
 * `matchGrade` at commit. `digest` identifies the rules (the ladder row's digest); `grades` are highest first. Plain
 * JSON, so it can live in a Job's basis as is.
 */
export interface GradeLadderSnapshot {
  readonly game_id: string;
  readonly product_id: string;
  readonly digest: string;
  readonly grades: readonly FrozenGrade[];
}

export interface MatchGradeInput {
  readonly snapshot: GradeLadderSnapshot;
  readonly target_grade: string;
  /** Items of the snapshot's product in its game. */
  readonly item_ids: readonly string[];
}

export interface GradeMatch {
  readonly item_id: string;
  readonly matched: boolean;
}

/** What the start-up ladder sync did, as `<game>/<product>` keys. */
export interface LadderSyncReport {
  /** Rows created for products that had none. */
  readonly created: readonly string[];
  /** Products whose code default changed: new snapshot written and every item (deleted ones too) regraded. */
  readonly regraded: readonly { readonly product: string; readonly items: number }[];
}

/**
 * One selector of an allocation's candidate read (ADR-0026 §3, matched before limited): the first `limit` live items
 * of `product_id` whose stored grade is `grade` (when given) and that meet every condition (the same compiler as
 * queries and ladders), recommended first, then newest, then id descending.
 */
export interface CandidateSelection {
  /** 先按这个单件来源去重，再截取 limit。 */
  readonly distinct_source_role?: string;
  readonly latest_by_content?: readonly string[];
  readonly product_id: string;
  readonly grade?: string;
  readonly conditions: readonly Condition[];
  readonly limit: number;
}

/** What an allocator may see of a candidate. */
export interface CandidateFacts {
  readonly source_item_id?: string;
  readonly id: string;
  readonly product_id: string;
  readonly attributes: Readonly<Record<string, unknown>>;
  readonly grade: string;
  readonly recommended: boolean;
  readonly created_at: Date;
}

/** What an export snapshot reads of an item (a cell's item or a direct source of one), deleted ones included. */
export interface SnapshotItem {
  readonly bake_output?: Readonly<Record<string, unknown>>;
  readonly id: string;
  readonly product_id: string;
  /** The value of the product's title attribute. */
  readonly title: string;
  readonly grade: string;
  readonly recommended: boolean;
  readonly attributes: Readonly<Record<string, unknown>>;
  readonly content: BlobRef;
  readonly deleted_at: Date | null;
}

/** A direct source relation (`item_sources`): `source_item_id` was the `role` source of `item_id`. */
export interface DirectSource {
  readonly item_id: string;
  readonly role: string;
  /** The order within a many-role; null for a single role. */
  readonly position: number | null;
  readonly source_item_id: string;
}

/** What a schedule's `ITEMS_STOCK_BELOW` condition counts (ADR-0017 §2). */
export interface StockQuery {
  readonly product_id: string;
  /** Only items whose grade is exactly this one. */
  readonly grade?: string;
}

/** What a declaration asks of an item (ADR-0043 §5): its attributes, media, sources, and what migrating to it does. */
export interface LifecycleTargetInput {
  readonly attributes: readonly AttributeCheckSpec[];
  readonly media: {
    readonly content: readonly string[];
    readonly report: readonly string[];
    /** Null: no size limit is judged. */
    readonly max_bytes: number | null;
  };
  readonly sources: readonly {
    readonly role: string;
    readonly required: boolean;
    readonly many: { readonly min: number; readonly max: number } | null;
  }[];
  /** Attribute renames, old to new. */
  readonly renames: readonly { readonly from: string; readonly to: string }[];
  /** 这次确认删掉的属性（旧名）：丢弃旧值，件保留。 */
  readonly drops: readonly string[];
  /** Values the confirmation gives to new required attributes. */
  readonly backfill: Readonly<Record<string, unknown>>;
}

/** An item as the lifecycle reads it (deleted ones too) with the number of sources it has in each role. */
export interface LifecycleBatchRow {
  readonly id: string;
  readonly attributes: Readonly<Record<string, unknown>>;
  readonly media_type: string;
  readonly content_sha256: string;
  readonly content_size_bytes: number;
  readonly report_media_type: string | null;
  readonly deleted: boolean;
  readonly source_counts: Readonly<Record<string, number>>;
}

export interface LifecycleBatch {
  readonly rows: readonly LifecycleBatchRow[];
  /** The id to continue after; null: that was the last page. */
  readonly next: string | null;
}

/** The judged result for one item: the attributes it will have, and the problem codes (null: it fits). */
export interface LifecycleOutcome {
  readonly id: string;
  /** The attributes as they were read; the write is refused for a row that changed since. */
  readonly before: Readonly<Record<string, unknown>>;
  readonly attributes: Readonly<Record<string, unknown>>;
  readonly invalid: readonly string[] | null;
}

export interface LifecycleWriteResult {
  readonly written: number;
  readonly trashed: number;
  /** Ids whose rows changed after they were read: judge them again. */
  readonly retry: readonly string[];
}

export interface ProductAudit {
  readonly items: number;
  readonly noncompliant: number;
  readonly samples: readonly { readonly item_id: string; readonly codes: readonly string[] }[];
}

export interface ItemsService {
  saveBake(tx: Tx, gameId: string, bake: PreparedBake): Promise<ModelRender>;
  saveRender(tx: Tx, gameId: string, render: ModelRender): Promise<void>;
  rendersByIds(tx: Tx, gameId: string, ids: readonly string[]): Promise<readonly ModelRender[]>;
  /** The attributes under the new names with the backfill (ADR-0043 §5); pure. */
  migrateAttributes(
    target: LifecycleTargetInput,
    attributes: Readonly<Record<string, unknown>>,
  ): Record<string, unknown>;
  /** Problem codes of an item under a target, `[]` when it fits; `attributes` are the migrated ones; pure. */
  judgeItem(
    target: LifecycleTargetInput,
    row: LifecycleBatchRow,
    attributes: Readonly<Record<string, unknown>>,
  ): string[];
  /** Counts a product's items (trashed ones too) and those not fitting `target` by attributes alone; `null` target: only counts. */
  auditProduct(tx: Tx, gameId: string, productId: string, target: LifecycleTargetInput | null): Promise<ProductAudit>;
  /** The next page of a product's items after `after`. */
  readLifecycleBatch(tx: Tx, gameId: string, productId: string, after: string | null): Promise<LifecycleBatch>;
  /**
   * Writes one judged batch in the caller's transaction: fitting items are rewritten under the new names (and product
   * id), the others go to the trash with their problem codes, held ones refuse (409 ITEM_HAS_HOLDERS).
   */
  writeLifecycleBatch(
    tx: Tx,
    gameId: string,
    request: {
      readonly product_id: string;
      readonly to_product_id: string;
      readonly outcomes: readonly LifecycleOutcome[];
    },
  ): Promise<LifecycleWriteResult>;
  /**
   * Locks these items (deleted ones too) FOR UPDATE in id order. The lifecycle takes the items before the albums' rows
   * (lock order: ladder, items, albums, cells) when it empties cells that hold them.
   */
  lockLifecycleItems(tx: Tx, gameId: string, itemIds: readonly string[]): Promise<void>;
  /** Live and deleted items of other products made from this product's items. */
  productBlockers(tx: Tx, gameId: string, productId: string): Promise<ObjectRef[]>;
  /** Removes a product's items and ladder; ITEM_HAS_HOLDERS when something outside holds them. */
  deleteProduct(tx: Tx, gameId: string, productId: string): Promise<{ deleted: number }>;
  /** After a rename: ladder row to the new id, conditions to the new names. */
  followRename(
    tx: Tx,
    gameId: string,
    rename: {
      readonly from: string;
      readonly to: string;
      readonly attribute_renames: readonly { from: string; to: string }[];
    },
  ): Promise<void>;
  /** Regrades a product's items under its ladder as it is. */
  regradeProduct(tx: Tx, gameId: string, productId: string): Promise<void>;

  /**
   * The largest content an item of the product may have (ADR-0042 §7): its `media.max_bytes`, else the configured
   * default. Import and production check the same value.
   */
  contentMaxBytes(gameId: string, productId: string): number;
  /**
   * Creates items of one product in the caller's transaction (a production result, ADR-0024 §1) and returns their ids
   * in input order. Lock order is fixed: the product's ladder row FOR SHARE → insert items and sources → clear the
   * ledger's `unreferenced_since` of their files. The grade comes from the locked row's rules. Source items are not
   * locked again (admission did). Throws AppError: PRODUCT_NOT_FOUND / PRODUCT_FROZEN, ITEM_ATTRIBUTE_INVALID,
   * MEDIA_TYPE_NOT_ALLOWED, VALIDATION_FAILED (sources; pointers `/items/<i>/sources/<j>/…`), ITEM_CONTENT_MISSING (a
   * file's ledger row was reclaimed: run the step again).
   */
  createItems(tx: Tx, input: CreateItemsInput): Promise<readonly string[]>;
  /**
   * Registers a file in the ledger (ADR-0018 §1) — call it in its own small transaction and commit before writing the
   * object: a new row is unreferenced from now, an unreferenced row is refreshed, a referenced row stays referenced.
   */
  registerBlob(tx: Tx, file: { readonly sha256: string; readonly size_bytes: number }): Promise<void>;
  /** Writes the file content-addressed unless it is already there (after `registerBlob` committed); idempotent. */
  putBlob(body: Uint8Array, mediaType: string): Promise<BlobRef>;
  /**
   * Items of the game among `ids` with their attributes and content reference, deleted ones included, in input order;
   * ids that name no item (purged, never existed, malformed) are left out. No lock.
   */
  facts(tx: Tx, gameId: string, ids: readonly string[]): Promise<readonly ItemFacts[]>;
  /** The bytes of a stored file, or null when the object is gone. Not checked against the digest (the caller does). */
  readBlob(file: BlobRef): Promise<Uint8Array | null>;
  /** Locks the live (not deleted) items among `ids` FOR SHARE, in id order, and returns them; others are left out. */
  lockAlive(tx: Tx, gameId: string, ids: readonly string[]): Promise<readonly AliveItem[]>;
  /** Existing candidates awaiting approval, required before downstream consumption. */
  unapproved(tx: Tx, gameId: string, ids: readonly string[]): Promise<readonly string[]>;
  requireApproved(tx: Tx, gameId: string, ids: readonly string[]): Promise<void>;
  /**
   * A ranking batch's commit (ADR-0015 §7): locks the live items among `ids` FOR NO KEY UPDATE in id order (the order
   * deletion locks them in; never FOR SHARE first, which would upgrade) and returns them with their attributes, in id
   * order; deleted ones are left out.
   */
  lockForRanking(tx: Tx, gameId: string, ids: readonly string[]): Promise<readonly RankableItem[]>;
  /** Marks items locked by `lockForRanking` in the same transaction as recommended. */
  markRecommended(tx: Tx, gameId: string, ids: readonly string[]): Promise<void>;
  /** The product's rules in effect now (no lock), to freeze into a Job's basis. */
  gradeLadderSnapshot(tx: Tx, gameId: string, productId: string): Promise<GradeLadderSnapshot>;
  /** Whether each item meets `target_grade` under the frozen snapshot (same compiler as grading), in input order. */
  matchGrade(tx: Tx, input: MatchGradeInput): Promise<readonly GradeMatch[]>;
  /** Summaries of `ids` in input order (purged ids as `{ id, purged: true }`), for Job outputs and other references. */
  summaries(tx: Tx, gameId: string, ids: readonly string[]): Promise<readonly ItemSummary[]>;
  /**
   * The start-up task (ADR-0023 §4): every declared product gets a ladder row. With `regrade` (the api process only),
   * each row is locked FOR UPDATE and, when the code default's digest differs, rewritten and the product's items
   * regraded in one statement. The worker passes `regrade: false`.
   */
  syncGradeLadders(tx: Tx, options: { readonly regrade: boolean }): Promise<LadderSyncReport>;
  /**
   * Album candidates (A19, ADR-0026 §2): `items:search` restricted to the query's product, live items only, leaving
   * out `exclude` (the items already in the album); paging and `total` computed with the exclusion. Same problems as
   * `items:search` (VALIDATION_FAILED, PRODUCT_NOT_FOUND). Items does not know albums: the caller passes the set.
   */
  searchCandidates(
    tx: Tx,
    gameId: string,
    query: CandidateQuery,
    exclude: readonly string[],
    prefer?: CandidatePreference,
  ): Promise<Page<ItemRow>>;
  /**
   * The ids among `itemIds` (live items of `productId`) that satisfy `conditions`, by the same check an item search
   * runs (ADR-0042 §9: placement and publishing judge an item as the candidate list shows it).
   */
  meetConditions(
    tx: Tx,
    gameId: string,
    productId: string,
    conditions: readonly Condition[],
    itemIds: readonly string[],
  ): Promise<ReadonlySet<string>>;
  /**
   * An allocation's candidates (ADR-0026 §3): for each selector, in input order, its first `limit` live items leaving
   * out `exclude` — conditions matched in SQL before the limit, never a limit before matching.
   */
  selectCandidates(
    tx: Tx,
    gameId: string,
    selectors: readonly CandidateSelection[],
    exclude: readonly string[],
  ): Promise<readonly (readonly CandidateFacts[])[]>;
  /** Items of the game among `ids` as an export snapshot reads them, in input order; unknown or purged ids left out. */
  snapshotItems(tx: Tx, gameId: string, ids: readonly string[]): Promise<readonly SnapshotItem[]>;
  /** The direct sources of the items among `ids` (one level), by item, then role, then position. */
  directSources(tx: Tx, gameId: string, ids: readonly string[]): Promise<readonly DirectSource[]>;
  /**
   * The stock of a schedule's condition (ADR-0017 §2, M5 2A): the product's items not deleted (exactly `grade` when
   * given), items in albums included. Throws AppError instead of counting when the stock cannot be told: unknown
   * product PRODUCT_NOT_FOUND, deactivated PRODUCT_FROZEN, PENDING items GRADE_LADDER_PENDING, a grade not in the
   * ladder in effect VALIDATION_FAILED (pointer `/grade`).
   */
  countStock(tx: Tx, gameId: string, query: StockQuery): Promise<number>;
}

/** 数据升级合同（ADR-0043 §8）：类型在 SDK，游戏只依赖 SDK；实现见 `application/upgrade-contract.ts`。 */
export type { ItemsUpgrade, RenderRecipe } from "@erp4/sdk";
