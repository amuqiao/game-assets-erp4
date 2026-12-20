// 模型详情与共享预设共用正式合同，渲染与导出均显式提交任务。
import type { operations } from "@erp4/api-types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { api, expectEmpty, unwrap } from "../client.ts";
import { type JobSubmission, useSubmitJob } from "./jobs.ts";

type RenderPage = operations["listModelRenders"]["responses"][200]["content"]["application/json"];
export type ModelRender = RenderPage["items"][number];
export type RenderRecipe = Exclude<ModelRender["recipe"], { purpose: "BAKE" }>;
type Presets = operations["getRenderPresets"]["responses"][200]["content"]["application/json"];
const CLIENT = { "x-client": "WORKBENCH" } as const;
const path = (gameId: string, itemId: string) => ({ game_id: gameId, item_id: itemId });
export const isModelProduct = (product: { media: { content: readonly string[] } } | undefined) =>
  product?.media.content.includes("model/gltf-binary") === true;

export async function fetchModelRenders(gameId: string, itemId: string, page = 1, pageSize = 12) {
  return unwrap(
    await api.GET("/api/games/{game_id}/items/{item_id}/renders", {
      params: { path: path(gameId, itemId), query: { page, page_size: pageSize } },
    }),
  );
}
export const useModelRenders = (gameId: string, itemId: string, page: number) =>
  useQuery({
    queryKey: [gameId, "model-renders", itemId, page],
    queryFn: () => fetchModelRenders(gameId, itemId, page),
  });
export function useRenderCover(gameId: string, itemId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (renderId: string | null) =>
      expectEmpty(
        await api.PUT("/api/games/{game_id}/items/{item_id}/render-cover", {
          params: { path: path(gameId, itemId), header: CLIENT },
          body: { render_id: renderId },
        }),
      ),
    onSuccess: () =>
      Promise.all(
        ["model-renders", "item", "items", "items-by-id", "items-by-id-batched"].map((resource) =>
          client.invalidateQueries({ queryKey: [gameId, resource] }),
        ),
      ),
  });
}
export const useRenderPresets = (gameId: string) =>
  useQuery({
    queryKey: [gameId, "render-presets"],
    queryFn: async () => {
      const response = await api.GET("/api/games/{game_id}/render-presets", { params: { path: { game_id: gameId } } });
      const data = unwrap(response),
        etag = response.response.headers.get("etag");
      if (etag === null) throw new Error("Render presets response has no ETag");
      return { data, etag };
    },
  });
export function useSaveRenderPresets(gameId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ data, etag }: { data: Presets; etag: string }) =>
      unwrap(
        await api.PUT("/api/games/{game_id}/render-presets", {
          params: { path: { game_id: gameId }, header: { ...CLIENT, "if-match": etag } },
          body: data,
        }),
      ),
    onSuccess: () => client.invalidateQueries({ queryKey: [gameId, "render-presets"] }),
  });
}
export function useModelExport(gameId: string) {
  const client = useQueryClient();
  const keys = useRef(new Map<string, string>());
  return useMutation({
    mutationFn: async ({
      models,
      ids,
      kind,
      recipes,
    }: {
      models: readonly string[];
      ids: readonly string[];
      kind: "RENDERS" | "HANDOFF";
      recipes: boolean;
    }) => {
      const signature = JSON.stringify({ models, ids, kind, recipes });
      const key = keys.current.get(signature) ?? crypto.randomUUID();
      keys.current.set(signature, key);
      const result = unwrap(
        await api.POST("/api/games/{game_id}/items:export", {
          params: { path: { game_id: gameId }, header: { ...CLIENT, "idempotency-key": key } },
          body: { item_ids: [...models], model_export: { kind, render_ids: [...ids], include_recipes: recipes } },
        }),
      );
      keys.current.delete(signature);
      return result;
    },
    onSuccess: () => client.invalidateQueries({ queryKey: [gameId, "jobs"] }),
  });
}

/** 同一会话中受理响应丢失时复用原幂等键，成功返回后允许再次生产。 */
export function useModelTask(gameId: string) {
  const submit = useSubmitJob(gameId);
  const keys = useRef(new Map<string, string>());
  return useMutation({
    mutationFn: async (submission: JobSubmission) => {
      const signature = JSON.stringify({ gameId, submission });
      const key = keys.current.get(signature) ?? crypto.randomUUID();
      keys.current.set(signature, key);
      const job = await submit.mutateAsync({ submission, key });
      keys.current.delete(signature);
      return job;
    },
  });
}
