// Texts (ADR-0019 §12, ADR-0040 §2.4a): the game's text provider setting (X1 with its `ETag`, X2 with `If-Match`), the
// same shape and rules as the image setting. The `ETag` is kept beside the setting in the query result; a write answers
// with the new one, which replaces the cached setting at once. A `412` rereads the setting before the error reaches the
// page.
import type { components } from "@erp4/api-types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, unwrap } from "../client.ts";
import { isStaleSettings } from "./images.ts";

type Schemas = components["schemas"];
export type TextSettings = Schemas["TextSettings"];
export type TextProvider = Schemas["TextProvider"];
export type TextSettingsUpdate = Schemas["TextSettingsUpdate"];

/** The setting and the `ETag` it was read with: the next write's `If-Match`. */
export interface TextSettingsHead {
  readonly settings: TextSettings;
  readonly etag: string;
}

const CLIENT = { "x-client": "WORKBENCH" as const };
const settingsKey = (gameId: string) => [gameId, "text-settings"];

/** The JSON body and `ETag` of a setting answer; an answer without the header is an error, not an unwritable setting. */
function headOf(result: { data?: TextSettings; error?: unknown; response: Response }): TextSettingsHead {
  const settings = unwrap(result);
  const etag = result.response.headers.get("ETag");
  if (etag === null) throw new Error("文本模型设置的响应缺少 ETag");
  return { settings, etag };
}

/** X1: the game's provider, default model and the options (each provider's models and whether its key is set). */
export const useTextSettings = (gameId: string) =>
  useQuery({
    queryKey: settingsKey(gameId),
    queryFn: async () =>
      headOf(await api.GET("/api/games/{game_id}/text-settings", { params: { path: { game_id: gameId } } })),
  });

/** X2: replaces the provider and default model under the cached `ETag`. */
export function useUpdateTextSettings(gameId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (body: TextSettingsUpdate) => {
      const head = client.getQueryData<TextSettingsHead>(settingsKey(gameId));
      if (head === undefined) throw new Error("文本模型设置还没有读到，不能修改");
      return headOf(
        await api.PUT("/api/games/{game_id}/text-settings", {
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
