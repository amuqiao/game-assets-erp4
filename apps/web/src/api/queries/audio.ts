// Audio (ADR-0042 §7, ADR-0040 §2.4b): the audio evidence list (V1: candidates of a Job's detail; the bytes are a plain
// URL, `lib/urls.ts`, V2) and the game's audio setting (V3 with its `ETag`, V4 with `If-Match`). The setting holds one
// pair per type (`sfx`, `music`, `voice`) under one `ETag`; a write sends all three. A `412` rereads the setting before the error
// reaches the page.
import type { components, operations } from "@erp4/api-types";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, unwrap } from "../client.ts";
import { isStaleSettings } from "./images.ts";

type Schemas = components["schemas"];
export type AudioEvidence = Schemas["AudioEvidence"];
export type AudioSettings = Schemas["AudioSettings"];
export type AudioProvider = Schemas["AudioProvider"];
export type AudioSettingsUpdate = Schemas["AudioSettingsUpdate"];
export type AudioEvidenceQuery = NonNullable<operations["listAudioEvidence"]["parameters"]["query"]>;

/** The setting and the `ETag` it was read with: the next write's `If-Match`. */
export interface AudioSettingsHead {
  readonly settings: AudioSettings;
  readonly etag: string;
}

const CLIENT = { "x-client": "WORKBENCH" as const };
const settingsKey = (gameId: string) => [gameId, "audio-settings"];

function headOf(result: { data?: AudioSettings; error?: unknown; response: Response }): AudioSettingsHead {
  const settings = unwrap(result);
  const etag = result.response.headers.get("ETag");
  if (etag === null) throw new Error("音频设置的响应缺少 ETag");
  return { settings, etag };
}

/** V1: one page of audio evidence, newest first; `poll` rereads it every `poll` ms (a Job tree still generating). */
export const useAudioEvidence = (
  gameId: string,
  query: AudioEvidenceQuery,
  enabled = true,
  poll: number | false = false,
) =>
  useQuery({
    queryKey: [gameId, "audio-evidence", query],
    queryFn: async () =>
      unwrap(await api.GET("/api/games/{game_id}/audio-evidence", { params: { path: { game_id: gameId }, query } })),
    placeholderData: keepPreviousData,
    refetchInterval: poll,
    enabled,
  });

/** V3: the game's providers and default models per type, the options and the models' capabilities. */
export const useAudioSettings = (gameId: string, enabled = true) =>
  useQuery({
    enabled,
    queryKey: settingsKey(gameId),
    queryFn: async () =>
      headOf(await api.GET("/api/games/{game_id}/audio-settings", { params: { path: { game_id: gameId } } })),
  });

/** V4: replaces all three pairs under the cached `ETag`. */
export function useUpdateAudioSettings(gameId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (body: AudioSettingsUpdate) => {
      const head = client.getQueryData<AudioSettingsHead>(settingsKey(gameId));
      if (head === undefined) throw new Error("音频设置还没有读到，不能修改");
      return headOf(
        await api.PUT("/api/games/{game_id}/audio-settings", {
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

/**
 * V2 asked for the reason a candidate cannot be played: a `410` (`EVIDENCE_EXPIRED`) arrives as the `ApiError` the page
 * shows. Only asked once playing has failed (`enabled`); an answer that is not an error means the file played badly,
 * which the page says as such.
 */
export const useAudioEvidenceReason = (gameId: string, evidenceId: string, enabled: boolean) =>
  useQuery({
    queryKey: [gameId, "audio-evidence-content", evidenceId],
    queryFn: async () => {
      const result = await api.GET("/api/games/{game_id}/audio-evidence/{evidence_id}/content", {
        params: { path: { game_id: gameId, evidence_id: evidenceId } },
        parseAs: "blob",
      });
      return unwrap(result).size;
    },
    retry: false,
    enabled,
  });
