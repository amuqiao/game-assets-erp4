// Public contract of the items module (pure declarations): the shared item schemas other modules' routes reuse, and the
// items service the host injects into modules that depend on `items` (production creates items, locks inputs, freezes
// ladders and judges `matched` through it; it never reaches into items' internals).
import type { BlobRef, Tx } from "@erp4/platform";
import type { Condition, ItemSummary } from "./schemas.ts";

export const ITEMS_MODULE_ID = "items";

export {
  AttributeValue,
  Condition,
  ItemQuery,
  ItemRow,
  ItemSummary,
  itemFilters,
  SortOrder,
} from "./schemas.ts";

/** A source of a new item: `position` is null for a single role, the order within a many-role otherwise. */
export interface ItemSourceInput {
  readonly role: string;
  readonly position: number | null;
  readonly item_id: string;
}

/** One item to create. Files are already in object storage and registered in the ledger (`registerBlob`). */
export interface NewItem {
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

export interface ItemsService {
  /**
   * Creates items of one product in the caller's transaction (a production result, ADR-0024 §1) and returns their ids
   * in input order. Lock order is fixed: the product's ladder row FOR SHARE → insert items and sources → clear the
   * ledger's `unreferenced_since` of their files. The grade comes from the locked row's rules. Source items are not
   * locked again (admission did). Throws AppError: PRODUCT_NOT_FOUND / PRODUCT_DEACTIVATED, ITEM_ATTRIBUTE_INVALID,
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
}
