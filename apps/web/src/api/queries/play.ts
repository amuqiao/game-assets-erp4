// Players and play shares (ADR-0029, ADR-0040 §2.7): the game's players (G8, registry data, one whole page), a PLAY share
// for an item's 「试玩」 (P1, 2 hours) with what its dialog needs (`usePlaySession`), the PREVIEW share behind 「原件 · 图」,
// reused per item × player while its 10 minutes last (ADR-0029 §3) instead of being created on every opening of the item,
// and the 试玩分享 page's list (P2) and revoke (P3).
import type { components, operations } from "@erp4/api-types";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, errorTitle, unwrap } from "../client.ts";
import { useSystemStatus } from "./system.ts";

type Schemas = components["schemas"];
export type Player = Schemas["Player"];
export type PlayerUse = Schemas["PlayerUse"];
export type PlayShareCreated = Schemas["PlayShareCreated"];
export type PlayShare = Schemas["PlayShare"];
export type PlayShareState = Schemas["PlayShareState"];
export type PlayShareListQuery = NonNullable<operations["listPlayShares"]["parameters"]["query"]>;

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

/** P1 for 「试玩」: a 2-hour PLAY share of the item with the player; the share list shows it from then on. */
export function useCreatePlayShare(gameId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ itemId, playerId }: { itemId: string; playerId: string }) =>
      createShare(gameId, { item_id: itemId, player_id: playerId, purpose: "PLAY", ttl_hours: PLAY_TTL_HOURS }),
    onSuccess: () => client.invalidateQueries({ queryKey: [gameId, "play-shares"] }),
  });
}

/**
 * 「试玩」 of an item of `productId`, wherever it is offered (件详情, 册编辑's selected cell): the product's PLAY player
 * (undefined while the players load, null when there is none), `start` (creates the share, reporting a refusal by its
 * title), the share once created (its dialog is open while it is set) and the system status that tells the dialog why a
 * share has no LAN address, read only while the dialog is open.
 */
export function usePlaySession(gameId: string, productId: string) {
  const players = usePlayers(gameId);
  const create = useCreatePlayShare(gameId);
  const [share, setShare] = useState<PlayShareCreated | null>(null);
  const status = useSystemStatus(share !== null);
  const player = players.data ? playerFor(players.data.items, productId, "PLAY") : undefined;
  const start = (itemId: string, onError: (title: string) => void) => {
    if (player == null) return;
    create.mutate(
      { itemId, playerId: player.id },
      { onSuccess: setShare, onError: (error) => onError(errorTitle(error)) },
    );
  };
  return {
    player,
    playersError: players.isError ? errorTitle(players.error) : null,
    loading: players.isPending || create.isPending,
    start,
    share,
    close: () => setShare(null),
    status: status.data,
  };
}

export type PlaySession = ReturnType<typeof usePlaySession>;

/** P2: one page of shares (the server lists only PLAY shares unless `purpose` says otherwise). */
export const usePlayShares = (gameId: string, query: PlayShareListQuery) =>
  useQuery({
    queryKey: [gameId, "play-shares", query],
    queryFn: async () =>
      unwrap(await api.GET("/api/games/{game_id}/play-shares", { params: { path: { game_id: gameId }, query } })),
    placeholderData: keepPreviousData,
  });

/** P3: revokes a share; a refusal (already revoked or expired) rereads the list too, so the row shows why. */
export function useRevokePlayShare(gameId: string) {
  const client = useQueryClient();
  const reread = () => client.invalidateQueries({ queryKey: [gameId, "play-shares"] });
  return useMutation({
    mutationFn: async (shareId: string) =>
      unwrap(
        await api.POST("/api/games/{game_id}/play-shares/{share_id}:revoke", {
          params: { path: { game_id: gameId, share_id: shareId }, header: CLIENT },
        }),
      ),
    onSuccess: reread,
    onError: reread,
  });
}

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
