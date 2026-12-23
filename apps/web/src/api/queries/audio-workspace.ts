import type { components } from "@erp4/api-types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, api, unwrap } from "../client.ts";

export type AudioWorkspaceView = components["schemas"]["AudioWorkspaceView"];
export type AudioWorkspace = AudioWorkspaceView["workspace"];
export type Direction = AudioWorkspace["directions"][number];
export type Combination = AudioWorkspace["combinations"][number];
export type AudioCue = AudioWorkspaceView["design"]["cues"][number];
export type AudioHead = { data: AudioWorkspaceView; etag: string };
const key = (gameId: string) => [gameId, "audio-workspace"];

export function useAudioWorkspace(gameId: string) {
  return useQuery({
    queryKey: key(gameId),
    queryFn: async (): Promise<AudioHead> => {
      const result = await api.GET("/api/games/{game_id}/audio-workspace", { params: { path: { game_id: gameId } } });
      const data = unwrap(result);
      const etag = result.response.headers.get("etag");
      if (!etag) throw new Error("音频工作台没有返回版本，请刷新后重试");
      return { data, etag };
    },
  });
}

export function useSaveAudioWorkspace(gameId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ head, workspace }: { head: AudioHead; workspace: AudioWorkspace }): Promise<AudioHead> => {
      const result = await api.PUT("/api/games/{game_id}/audio-workspace", {
        params: { path: { game_id: gameId }, header: { "x-client": "WORKBENCH", "if-match": head.etag } },
        body: { activation: head.data.activation, workspace },
      });
      const data = unwrap(result);
      const etag = result.response.headers.get("etag");
      if (!etag) throw new Error("保存后没有返回版本，请刷新核对保存结果");
      return { data, etag };
    },
    onSuccess: (next) => client.setQueryData(key(gameId), next),
    onError: (error) =>
      error instanceof ApiError && [409, 412].includes(error.status)
        ? client.invalidateQueries({ queryKey: key(gameId) })
        : undefined,
  });
}
