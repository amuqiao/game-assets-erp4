// Players and play shares (ADR-0029, ADR-0040 §2.7): the game's players (G8, registry data, one whole page), a PLAY share
// for the item's 「试玩」 (P1, 2 hours) and the PREVIEW share behind 「原件 · 图」, reused per item × player while its
// 10 minutes last (ADR-0029 §3) instead of being created on every opening of the item.
import type { components } from "@erp4/api-types";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api, unwrap } from "../client.ts";

type Schemas = components["schemas"];
export type Player = Schemas["Player"];
export type PlayerUse = Schemas["PlayerUse"];
export type PlayShareCreated = Schemas["PlayShareCreated"];

const WHOLE = { page: 1, page_size: 200 } as const;
const CLIENT = { "x-client": "WORKBENCH" as const };

/** The workbench's play shares last 2 hours (ADR-0029 §3). */
export const PLAY_TTL_HOURS = 2;
/** A preview share lasts 10 minutes; it is reused until this long before it ends, so the player can still load. */
export const PREVIEW_LIFETIME_MS = 10 * 60_000;
export const PREVIEW_REUSE_MARGIN_MS = 60_000;

/** G8: the game's players; pages pick by `product_ids` and `uses`. */
export const usePlayers = (gameId: string) =>
  useQuery({
    queryKey: [gameId, "players", WHOLE],
    queryFn: async () =>
      unwrap(await api.GET("/api/games/{game_id}/players", { params: { path: { game_id: gameId }, query: WHOLE } })),
  });

/** The first player (in declaration order) of `productId` for `use`, or null. */
export const playerFor = (players: readonly Player[], productId: string, use: PlayerUse): Player | null =>
  players.find((p) => p.uses.includes(use) && p.product_ids.includes(productId)) ?? null;

async function createShare(gameId: string, body: Schemas["PlayShareCreation"]): Promise<PlayShareCreated> {
  return unwrap(
    await api.POST("/api/games/{game_id}/play-shares", {
      params: { path: { game_id: gameId }, header: CLIENT },
      body,
    }),
  );
}

/** P1 for 「试玩」: a 2-hour PLAY share of the item with the player. */
export const useCreatePlayShare = (gameId: string) =>
  useMutation({
    mutationFn: ({ itemId, playerId }: { itemId: string; playerId: string }) =>
      createShare(gameId, { item_id: itemId, player_id: playerId, purpose: "PLAY", ttl_hours: PLAY_TTL_HOURS }),
  });

/**
 * P1 for 「原件 · 图」: the PREVIEW share of item × player, cached for its lifetime. The query is fresh until shortly
 * before the share expires (so reopening the item reuses it) and kept in the cache as long as a share can live; it never
 * refetches on its own, and a failed creation is not retried.
 */
export const usePreviewShare = (gameId: string, itemId: string, playerId: string) =>
  useQuery({
    queryKey: [gameId, "preview-share", { item_id: itemId, player_id: playerId }],
    queryFn: () => createShare(gameId, { item_id: itemId, player_id: playerId, purpose: "PREVIEW" }),
    staleTime: (query) =>
      query.state.data === undefined
        ? 0
        : Math.max(0, Date.parse(query.state.data.expires_at) - Date.now() - PREVIEW_REUSE_MARGIN_MS),
    gcTime: PREVIEW_LIFETIME_MS,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
