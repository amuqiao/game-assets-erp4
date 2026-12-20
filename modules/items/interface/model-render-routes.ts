// 模型抽屉与 CLI 共用的接口。只在入口开启事务。
import {
  AppError,
  blobKey,
  clientHeaders,
  type Database,
  defineRoute,
  type ModuleRoute,
  multipartBody,
  type ObjectStorage,
  pageParams,
  problemResponses,
  sendRanged,
} from "@erp4/platform";
import { RenderRecipeContent } from "@erp4/sdk";
import { z } from "zod";
import type { ItemsDeps } from "../application/deps.ts";
import { BakeMetadata, commitBake, prepareBake } from "../application/import-bake.ts";
import {
  getModelRender,
  getRenderPresets,
  listModelRenders,
  RenderPresetInput,
  saveRenderPresets,
  setModelRenderCover,
} from "../application/model-renders.ts";
import { BakeRecipe } from "../contract/model-renders.ts";
import { FilePart, jsonFromText } from "./schemas.ts";

const BakeForm = z
  .strictObject({ metadata: z.preprocess(jsonFromText, BakeMetadata), content: FilePart })
  .meta({ id: "ModelBakeForm" });
const ModelRender = z
  .strictObject({
    id: z.string(),
    model_id: z.string(),
    name: z.string(),
    recipe: z.union([RenderRecipeContent, BakeRecipe]),
    model_sha256: z.string(),
    image_id: z.string(),
    content: z.strictObject({ sha256: z.string(), size_bytes: z.int(), media_type: z.string() }),
    created_at: z.iso.datetime(),
  })
  .meta({ id: "ModelRender" });
const params = z.strictObject({ game_id: z.string(), item_id: z.uuid() });
const game = z.strictObject({ game_id: z.string() });
const presets = z.strictObject({ presets: RenderPresetInput.shape.presets }).meta({ id: "RenderPresets" });
const binary = z.string().meta({ format: "binary" });
export function modelRenderRoutes({
  database,
  storage,
  deps,
}: {
  database: Pick<Database, "transaction">;
  storage: Pick<ObjectStorage, "openStream" | "putBlob">;
  deps: ItemsDeps;
}): ModuleRoute[] {
  const limit = 16 * 1024 * 1024;
  return [
    defineRoute({
      method: "POST",
      url: "/api/games/:game_id/items/:item_id/renders",
      preValidation: multipartBody({ ceiling: limit, limitFor: () => limit }),
      schema: {
        operationId: "importModelBake",
        tags: ["items"],
        summary: "按离线收据登记模型的单张烘焙图",
        params,
        headers: clientHeaders,
        body: { content: { "multipart/form-data": { schema: BakeForm } } },
        response: { 200: ModelRender, ...problemResponses(404, 409, 413, 422) },
      },
      handler: async (request) => {
        const { game_id: game, item_id: model } = request.params;
        const { metadata, content } = request.body as z.output<typeof BakeForm>;
        const prepared = await database.transaction((tx) =>
          prepareBake(tx, deps, game, model.toLowerCase(), metadata, content),
        );
        if ("id" in prepared) return prepared;
        await storage.putBlob(content.bytes, prepared.content.media_type);
        return database.transaction((tx) => commitBake(tx, deps, game, prepared));
      },
    }),
    defineRoute({
      method: "GET",
      url: "/api/games/:game_id/items/:item_id/renders",
      schema: {
        operationId: "listModelRenders",
        tags: ["items"],
        summary: "模型的持久渲染记录",
        params,
        querystring: z.strictObject(pageParams),
        response: {
          200: z.strictObject({
            items: z.array(ModelRender),
            total: z.int(),
            page: z.int(),
            page_size: z.int(),
            cover_id: z.string().nullable(),
          }),
          ...problemResponses(404, 422),
        },
      },
      handler: (request) => {
        deps.catalogs.game(request.params.game_id);
        return database.transaction((tx) =>
          listModelRenders(
            tx,
            deps,
            request.params.game_id,
            request.params.item_id,
            request.query.page,
            request.query.page_size,
          ),
        );
      },
    }),
    defineRoute({
      method: "GET",
      url: "/api/games/:game_id/items/:item_id/renders/:render_id/content",
      schema: {
        operationId: "getModelRenderContent",
        tags: ["items"],
        summary: "下载模型渲染原图",
        params: params.extend({ render_id: z.uuid() }),
        headers: z.looseObject({
          "if-none-match": z.string().optional(),
          range: z.string().optional(),
          "if-range": z.string().optional(),
        }),
        response: { 200: binary, 206: binary, 304: z.null(), ...problemResponses(404, 416, 422) },
      },
      handler: async (request, reply) => {
        const p = request.params;
        deps.catalogs.game(p.game_id);
        const r = await database.transaction((tx) => getModelRender(tx, deps, p.game_id, p.item_id, p.render_id));
        const etag = `"${r.content.sha256}"`;
        reply.header("etag", etag).header("cache-control", "public, max-age=31536000, immutable");
        if (
          request.headers["if-none-match"]
            ?.split(",")
            .some((t) => t.trim().replace(/^W\//, "") === etag || t.trim() === "*")
        )
          return reply.code(304).send(null);
        reply.type("image/png").header("content-disposition", `attachment; filename="${r.id}.png"`);
        return sendRanged(request, reply, {
          etag,
          size_bytes: r.content.size_bytes,
          open: (range) => storage.openStream(blobKey(r.content.sha256), range),
          missing: () => new AppError("ITEM_CONTENT_MISSING"),
        });
      },
    }),
    defineRoute({
      method: "PUT",
      url: "/api/games/:game_id/items/:item_id/render-cover",
      schema: {
        operationId: "setModelRenderCover",
        tags: ["items"],
        summary: "设置模型封面",
        params,
        headers: clientHeaders,
        body: z.strictObject({ render_id: z.uuid().nullable() }),
        response: { 204: z.null(), ...problemResponses(404, 409, 422) },
      },
      handler: async (request, reply) => {
        deps.catalogs.game(request.params.game_id);
        await database.transaction((tx) =>
          setModelRenderCover(tx, deps, request.params.game_id, request.params.item_id, request.body.render_id),
        );
        return reply.code(204).send(null);
      },
    }),
    defineRoute({
      method: "GET",
      url: "/api/games/:game_id/render-presets",
      schema: {
        operationId: "getRenderPresets",
        tags: ["items"],
        summary: "共享渲染预设",
        params: game,
        response: { 200: presets, ...problemResponses(404) },
      },
      handler: async (request, reply) => {
        deps.catalogs.game(request.params.game_id);
        const result = await database.transaction((tx) => getRenderPresets(tx, deps, request.params.game_id));
        reply.header("etag", result.etag);
        return { presets: result.presets };
      },
    }),
    defineRoute({
      method: "PUT",
      url: "/api/games/:game_id/render-presets",
      schema: {
        operationId: "saveRenderPresets",
        tags: ["items"],
        summary: "整体替换共享渲染预设",
        params: game,
        headers: clientHeaders.extend({ "if-match": z.string().optional() }),
        body: RenderPresetInput,
        response: { 200: presets, ...problemResponses(404, 412, 422, 428) },
      },
      handler: async (request, reply) => {
        deps.catalogs.game(request.params.game_id);
        const result = await database.transaction((tx) =>
          saveRenderPresets(tx, deps, request.params.game_id, request.body, request.headers["if-match"]),
        );
        reply.header("etag", result.etag);
        return { presets: result.presets };
      },
    }),
  ];
}
