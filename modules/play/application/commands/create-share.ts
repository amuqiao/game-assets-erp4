// P1 (ADR-0029 §3, ADR-0040 §2.7): a share of one live item with a player of the game for one use. The token is
// returned once and only its SHA-256 is stored; the player addresses are absolute (local and, when on, LAN).
import { AppError, type Tx } from "@erp4/platform";
import type { PlayerUse } from "@erp4/sdk";
import type { z } from "zod";
import type { PlayShareCreated } from "../../contract/schemas.ts";
import { expiryOf, ttlAllowed } from "../../domain/share.ts";
import { auditFields, type PlayDeps, playerOf, requireGame, shareRef } from "../deps.ts";
import type { ShareRecord } from "../ports.ts";
import { issueToken, tokenHash } from "../tokens.ts";
import { shareView } from "../views.ts";

export interface CreateShareInput {
  readonly item_id: string;
  readonly player_id: string;
  readonly purpose: PlayerUse;
  readonly ttl_hours?: number | undefined;
}

/** `<base>/players/<game>/<entry>#token=<token>`. */
function playerUrl(base: string, gameId: string, entry: string, token: string): string {
  return `${base}/players/${encodeURIComponent(gameId)}/${entry}#token=${token}`;
}

export async function createShare(
  tx: Tx,
  deps: PlayDeps,
  gameId: string,
  input: CreateShareInput,
): Promise<z.output<typeof PlayShareCreated>> {
  const game = requireGame(deps, gameId);
  if (!ttlAllowed(input.purpose, input.ttl_hours))
    throw new AppError("VALIDATION_FAILED", {
      errors: [{ pointer: "/ttl_hours", code: "NOT_ALLOWED", message: "预览固定 10 分钟，不接受 ttl_hours" }],
    });
  const player = playerOf(game, input.player_id);
  if (player === undefined) throw new AppError("PLAYER_NOT_FOUND", { detail: input.player_id });
  if (!player.uses.includes(input.purpose)) throw new AppError("PLAYER_USE_MISMATCH", { detail: input.purpose });
  const [facts] = await deps.items.facts(tx, gameId, [input.item_id]);
  if (facts === undefined) throw new AppError("NOT_FOUND", { detail: `件 ${input.item_id}` });
  if (facts.deleted_at !== null) throw new AppError("ITEM_DELETED");
  // FOR SHARE: the item stays live until the share is recorded (a share never blocks deleting it later).
  const [alive] = await deps.items.lockAlive(tx, gameId, [facts.id]);
  if (alive === undefined) throw new AppError("ITEM_DELETED");
  if (!player.products.includes(alive.product_id))
    throw new AppError("PLAYER_PRODUCT_MISMATCH", { detail: alive.product_id });
  const addresses = deps.addresses;
  if (addresses === undefined)
    throw new Error("Play addresses are not bound: the api process binds them (assembleHost({ play }))");

  const now = deps.now();
  const id = deps.newId();
  const token = issueToken(id);
  const share: ShareRecord = {
    id,
    game_id: gameId,
    item_id: alive.id,
    player_id: player.id,
    purpose: input.purpose,
    token_hash: tokenHash(token),
    created_at: now,
    expires_at: expiryOf(input.purpose, input.ttl_hours, now),
    revoked_at: null,
  };
  await deps.store.insert(tx, share);
  const [summary] = await deps.items.summaries(tx, gameId, [share.item_id]);
  if (summary === undefined || summary.purged) throw new Error(`Item ${share.item_id} is locked but has no summary`);
  await deps.audit.record(tx, {
    object: shareRef(share, summary.title),
    action: "PLAY_SHARE_CREATE",
    after: auditFields(share),
  });
  return {
    ...shareView(deps.registry.errors, share, summary, now),
    token,
    play_url: playerUrl(addresses.apiUrl, gameId, player.entry, token),
    lan_url: addresses.lanUrl === null ? null : playerUrl(addresses.lanUrl, gameId, player.entry, token),
  };
}
