// The port of the product lifecycle (ADR-0043 §5) over the items tables: pages of a product's items, locked rewrites,
// the move to the trash with a reason, and the ladder rows' follow-up of a rename or a deletion.
import type { Tx } from "@erp4/platform";

/** An item as the lifecycle reads it, deleted ones included. */
export interface LifecycleRow {
  readonly id: string;
  readonly attributes: Readonly<Record<string, unknown>>;
  readonly media_type: string;
  readonly content_sha256: string;
  readonly content_size_bytes: number;
  readonly report_media_type: string | null;
  readonly deleted: boolean;
}

export interface ItemLifecycleStore {
  /** The next `limit` items of the product after `after` (id order), without locking. */
  page(tx: Tx, gameId: string, productId: string, after: string | null, limit: number): Promise<LifecycleRow[]>;
  /** The rows among `ids`, locked FOR UPDATE in id order. */
  lock(tx: Tx, gameId: string, ids: readonly string[]): Promise<LifecycleRow[]>;
  /** New attributes and product id. */
  rewrite(tx: Tx, id: string, attributes: Readonly<Record<string, unknown>>, productId: string): Promise<void>;
  /** To the trash with the reason (problem codes); generation +1. */
  trash(tx: Tx, id: string, reason: string): Promise<void>;
  /**
   * The renamed product's ladder: a runtime ladder (the user's) and the tombstones move to the new id, replacing the target's
   * own row; a code-default ladder is dropped and the target's own row (the new code's default) stays.
   */
  renameLadder(tx: Tx, gameId: string, from: string, to: string): Promise<void>;
  /** Drops the product's ladder row (tombstones go with it). */
  dropLadder(tx: Tx, gameId: string, productId: string): Promise<void>;
  /** Items of other products made from items of this one, deleted ones included: `{ id, product_id }`. */
  downstream(tx: Tx, gameId: string, productId: string): Promise<{ id: string; product_id: string }[]>;
}
