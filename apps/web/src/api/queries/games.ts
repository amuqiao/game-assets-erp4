// Registry data (ADR-0011 §2): each list is whole (≤200 per kind), so one page of 200 is read and the page filters,
// searches and sorts locally (ADR-0031 §4). Query keys follow `[game_id, resource, params]` (ADR-0031 §3).
import type { components } from "@erp4/api-types";
import { useQuery } from "@tanstack/react-query";
import { api, unwrap } from "../client.ts";

export type Game = components["schemas"]["Game"];
export type Product = components["schemas"]["Product"];
export type AttributeDeclaration = components["schemas"]["AttributeDeclaration"];
export type JobType = components["schemas"]["JobType"];

/** The registry's page size: a whole list in one read. */
const WHOLE = { page: 1, page_size: 200 } as const;

/** G1: the games the api has loaded (top bar switcher). */
export const useGames = () =>
  useQuery({
    queryKey: ["games", WHOLE],
    queryFn: async () => unwrap(await api.GET("/api/games", { params: { query: WHOLE } })),
  });

/** G2: the game's products with their attribute declarations. */
export const useProducts = (gameId: string) =>
  useQuery({
    queryKey: [gameId, "products", WHOLE],
    queryFn: async () =>
      unwrap(await api.GET("/api/games/{game_id}/products", { params: { path: { game_id: gameId }, query: WHOLE } })),
  });

/** G3: the game's and the platform's Job types, with their parameter schemas. */
export const useJobTypes = (gameId: string, enabled = true) =>
  useQuery({
    enabled,
    queryKey: [gameId, "job-types", WHOLE],
    queryFn: async () =>
      unwrap(await api.GET("/api/games/{game_id}/job-types", { params: { path: { game_id: gameId }, query: WHOLE } })),
  });

export type Preset = components["schemas"]["Preset"];

/** G4: the game's presets (快捷生产, prefill of 新建生产). */
export const usePresets = (gameId: string) =>
  useQuery({
    queryKey: [gameId, "presets", WHOLE],
    queryFn: async () =>
      unwrap(await api.GET("/api/games/{game_id}/presets", { params: { path: { game_id: gameId }, query: WHOLE } })),
  });
