// The read-only play gateway W1–W3 (ADR-0029 §3): the Bearer token decides the share and so the game. A missing,
// malformed, unknown, expired or revoked token, and a share whose player or product left the code, all answer the same
// 404 (nothing to learn by probing); a usable share of a deleted or purged item answers 410.
import type { SnapshotItem } from "@erp4/mod-items";
import { AppError, type BlobRef, type Tx } from "@erp4/platform";
import type { GameDeclaration, PlayerDeclaration, ProductDeclaration } from "@erp4/sdk";
import type { z } from "zod";
import type { PlayShareContext } from "../contract/schemas.ts";
import { shareState } from "../domain/share.ts";
import { type PlayDeps, playerOf } from "./deps.ts";
import type { ShareRecord } from "./ports.ts";
import { bearerToken, shareIdOf, tokenMatches } from "./tokens.ts";

export interface OpenedShare {
  readonly share: ShareRecord;
  readonly game: GameDeclaration;
  readonly player: PlayerDeclaration;
  readonly product: ProductDeclaration;
  readonly item: SnapshotItem;
}

const invalid = () => new AppError("PLAY_SHARE_NOT_FOUND");

/** A well-formed share token from an `Authorization: Bearer` header; 404 for anything else, before any transaction. */
export interface GatewayToken {
  readonly token: string;
  readonly shareId: string;
}

export function gatewayToken(authorization: string | undefined): GatewayToken {
  const token = bearerToken(authorization);
  const shareId = token === undefined ? undefined : shareIdOf(token);
  if (token === undefined || shareId === undefined) throw invalid();
  return { token, shareId };
}

/** The usable share a token names, with its game, player, product and live item. */
export async function openShare(tx: Tx, deps: PlayDeps, { token, shareId }: GatewayToken): Promise<OpenedShare> {
  const share = await deps.store.find(tx, shareId);
  if (share === undefined || !tokenMatches(token, share.token_hash) || shareState(share, deps.now()) !== "ACTIVE")
    throw invalid();
  const game = deps.registry.game(share.game_id);
  const player = game === undefined ? undefined : playerOf(game, share.player_id);
  if (game === undefined || player === undefined) throw invalid();
  const [item] = await deps.items.snapshotItems(tx, share.game_id, [share.item_id]);
  if (item === undefined || item.deleted_at !== null) throw new AppError("PLAY_ITEM_DELETED");
  const product = game.products.find((p) => p.id === item.product_id);
  if (product === undefined || !player.products.includes(product.id)) throw invalid();
  return { share, game, player, product, item };
}

/** The share's product as G2 publishes it; the player declares it, so it is in the code (a miss is a wiring bug). */
function declared(deps: PlayDeps, gameId: string, productId: string): z.output<typeof PlayShareContext>["product"] {
  const product = deps.games.declaredProduct(gameId, productId);
  if (product === undefined) throw new Error(`Product ${gameId}/${productId} of an open share is not declared`);
  return product;
}

/** W1: what the player reads at start-up. Purged sources are left out (nothing to read). */
export async function shareContext(
  tx: Tx,
  deps: PlayDeps,
  token: GatewayToken,
): Promise<z.output<typeof PlayShareContext>> {
  const { share, game, product, item } = await openShare(tx, deps, token);
  const sources = await deps.items.directSources(tx, share.game_id, [item.id]);
  const facts = new Map(
    (
      await deps.items.facts(
        tx,
        share.game_id,
        sources.map((s) => s.source_item_id),
      )
    ).map((f) => [f.id, f]),
  );
  return {
    share: {
      id: share.id,
      player_id: share.player_id,
      purpose: share.purpose,
      expires_at: share.expires_at.toISOString(),
    },
    game: { id: game.id, title: game.title },
    product: declared(deps, game.id, product.id),
    item: {
      id: item.id,
      title: item.title,
      attributes: item.attributes as z.output<typeof PlayShareContext>["item"]["attributes"],
      content: { media_type: item.content.media_type, size_bytes: item.content.size_bytes },
    },
    sources: sources.flatMap((s) => {
      const source = facts.get(s.source_item_id);
      return source === undefined
        ? []
        : [{ role: s.role, position: s.position, item_id: s.source_item_id, media_type: source.content.media_type }];
    }),
  };
}

/** W2: the shared item's content file. */
export async function sharedContent(tx: Tx, deps: PlayDeps, token: GatewayToken): Promise<BlobRef> {
  return (await openShare(tx, deps, token)).item.content;
}

/** W3: the content file of the item's `role` source at `position` (a single role's only source is position 0). */
export async function sharedSource(
  tx: Tx,
  deps: PlayDeps,
  token: GatewayToken,
  role: string,
  position: number,
): Promise<BlobRef> {
  const { share, item } = await openShare(tx, deps, token);
  const source = (await deps.items.directSources(tx, share.game_id, [item.id])).find(
    (s) => s.role === role && (s.position ?? 0) === position,
  );
  const [facts] = source === undefined ? [] : await deps.items.facts(tx, share.game_id, [source.source_item_id]);
  if (facts === undefined) throw new AppError("PLAY_SOURCE_NOT_FOUND", { detail: `${role}[${position}]` });
  return facts.content;
}
