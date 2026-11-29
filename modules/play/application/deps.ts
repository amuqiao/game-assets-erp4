// What the play use cases share: their dependencies, the game and player lookups, and the share's audit reference.
import type { GamesService } from "@erp4/mod-games";
import type { ItemsService } from "@erp4/mod-items";
import { AppError, type Audit, type FrozenRegistry, type ObjectRef, type ObjectStorage } from "@erp4/platform";
import type { GameDeclaration, PlayerDeclaration } from "@erp4/sdk";
import type { ShareRecord, ShareStore } from "./ports.ts";

/**
 * The absolute addresses players are opened at (ADR-0029 §3): `apiUrl` is `ERP4_API_URL` (the local listener),
 * `lanUrl` is `http://<ERP4_PLAY_PUBLIC_HOST>` when the LAN listener is on, null otherwise. Only the api process knows
 * them; it binds them through the host (`assembleHost({ play })`).
 */
export interface PlayAddresses {
  readonly apiUrl: string;
  readonly lanUrl: string | null;
}

export interface PlayDeps {
  readonly store: ShareStore;
  readonly items: Pick<ItemsService, "lockAlive" | "facts" | "summaries" | "snapshotItems" | "directSources">;
  /** W1's product projection (the one G2 publishes). */
  readonly games: Pick<GamesService, "declaredProduct">;
  readonly storage: Pick<ObjectStorage, "openStream">;
  readonly registry: Pick<FrozenRegistry, "game" | "errors">;
  readonly audit: Audit;
  readonly newId: () => string;
  readonly now: () => Date;
  /** Undefined in processes that serve no play URLs (worker, offline export): creating a share then fails loudly. */
  readonly addresses: PlayAddresses | undefined;
}

/** The game's declaration; GAME_NOT_FOUND when the host does not run it. */
export function requireGame(deps: Pick<PlayDeps, "registry">, gameId: string): GameDeclaration {
  const game = deps.registry.game(gameId);
  if (game === undefined) throw new AppError("GAME_NOT_FOUND", { detail: gameId });
  return game;
}

export function playerOf(game: GameDeclaration, playerId: string): PlayerDeclaration | undefined {
  return (game.players ?? []).find((p) => p.id === playerId);
}

export function shareRef(share: Pick<ShareRecord, "id" | "player_id">, itemTitle: string): ObjectRef {
  return { kind: "PLAY_SHARE", id: share.id, name: `${itemTitle} · ${share.player_id}` };
}

/** The business fields of a share for the audit record (never the token or its hash). */
export function auditFields(share: ShareRecord): Record<string, unknown> {
  return {
    item_id: share.item_id,
    player_id: share.player_id,
    purpose: share.purpose,
    expires_at: share.expires_at.toISOString(),
    revoked_at: share.revoked_at?.toISOString() ?? null,
  };
}
