// The play module's port: the share store (implemented over `play.shares` in infrastructure, in memory in unit tests).
import type { Tx } from "@erp4/platform";
import type { PlayerUse } from "@erp4/sdk";
import type { PlayShareState } from "../contract/schemas.ts";

export interface ShareRecord {
  readonly id: string;
  readonly game_id: string;
  readonly item_id: string;
  readonly player_id: string;
  readonly purpose: PlayerUse;
  readonly token_hash: string;
  readonly created_at: Date;
  readonly expires_at: Date;
  readonly revoked_at: Date | null;
}

export interface ShareListFilter {
  readonly game_id: string;
  readonly purposes: readonly PlayerUse[];
  readonly states?: readonly PlayShareState[];
  readonly item_id?: string;
  readonly player_id?: string;
  readonly created_from?: Date;
  readonly created_to?: Date;
}

export interface ShareListPlan {
  readonly filter: ShareListFilter;
  /** Validated sort values (`created_at`, `-expires_at`...); the id breaks ties. */
  readonly sort: readonly string[];
  /** The moment `states` are computed at. */
  readonly now: Date;
  readonly offset: number;
  readonly limit: number;
}

export interface ShareStore {
  insert(tx: Tx, share: ShareRecord): Promise<void>;
  /** The share with this id in any game (the gateway: the token decides the game); undefined for unknown ids. */
  find(tx: Tx, shareId: string): Promise<ShareRecord | undefined>;
  /** The share of the game locked FOR UPDATE; undefined when the game has none with this id. */
  lock(tx: Tx, gameId: string, shareId: string): Promise<ShareRecord | undefined>;
  /** Sets `revoked_at` of a locked share and returns it. */
  revoke(tx: Tx, shareId: string, at: Date): Promise<ShareRecord>;
  list(tx: Tx, plan: ShareListPlan): Promise<{ rows: ShareRecord[]; total: number }>;
}
