// Images (ADR-0019, ADR-0040 §2.4): the evidence list (M1: candidates of the evidence picker and of a Job's detail; the
// bytes are a plain URL, `lib/urls.ts`) and the game's image provider setting (M3 with its `ETag`, M4 with `If-Match`).
// The setting's `ETag` is kept beside it in the query result; a write answers with the new one, which replaces the cached
// setting at once. A `412` (changed elsewhere meanwhile) rereads the setting before the error reaches the page.
import type { components, operations } from "@erp4/api-types";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, api, unwrap } from "../client.ts";

type Schemas = components["schemas"];
export type Evidence = Schemas["Evidence"];
export type ImageSettings = Schemas["ImageSettings"];
export type ImageProvider = Schemas["ImageProvider"];
export type ImageSettingsUpdate = Schemas["ImageSettingsUpdate"];
export type EvidenceQuery = NonNullable<operations["listImageEvidence"]["parameters"]["query"]>;

/** The setting and the `ETag` it was read with: the next write's `If-Match`. */
export interface ImageSettingsHead {
  readonly settings: ImageSettings;
  readonly etag: string;
}

const CLIENT = { "x-client": "WORKBENCH" as const };
const settingsKey = (gameId: string) => [gameId, "image-settings"];

/** The JSON body and `ETag` of a setting answer; an answer without the header is an error, not an unwritable setting. */
function headOf(result: { data?: ImageSettings; error?: unknown; response: Response }): ImageSettingsHead {
  const settings = unwrap(result);
  const etag = result.response.headers.get("ETag");
  if (etag === null) throw new Error("生图设置的响应缺少 ETag");
  return { settings, etag };
}

/**
 * M1: one page of evidence, newest first; `poll` rereads it every `poll` ms (a Job tree still buying images). Expired
 * evidence is never listed.
 */
export const useEvidence = (gameId: string, query: EvidenceQuery, enabled = true, poll: number | false = false) =>
  useQuery({
    queryKey: [gameId, "image-evidence", query],
    queryFn: async () =>
      unwrap(await api.GET("/api/games/{game_id}/image-evidence", { params: { path: { game_id: gameId }, query } })),
    placeholderData: keepPreviousData,
    refetchInterval: poll,
    enabled,
  });

/** M3: the game's provider, default model and the options (each provider's models and whether its key is set). */
export const useImageSettings = (gameId: string) =>
  useQuery({
    queryKey: settingsKey(gameId),
    queryFn: async () =>
      headOf(await api.GET("/api/games/{game_id}/image-settings", { params: { path: { game_id: gameId } } })),
  });

/** Whether a failed write was refused because the setting changed since it was read. */
export const isStaleSettings = (error: unknown): boolean => error instanceof ApiError && error.status === 412;

/** M4: replaces the provider and default model under the cached `ETag`. */
export function useUpdateImageSettings(gameId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (body: ImageSettingsUpdate) => {
      const head = client.getQueryData<ImageSettingsHead>(settingsKey(gameId));
      if (head === undefined) throw new Error("生图设置还没有读到，不能修改");
      return headOf(
        await api.PUT("/api/games/{game_id}/image-settings", {
          params: { path: { game_id: gameId }, header: { ...CLIENT, "if-match": head.etag } },
          body,
        }),
      );
    },
    onSuccess: (head) => client.setQueryData(settingsKey(gameId), head),
    onError: (error) =>
      isStaleSettings(error) ? client.invalidateQueries({ queryKey: settingsKey(gameId) }) : undefined,
  });
}
