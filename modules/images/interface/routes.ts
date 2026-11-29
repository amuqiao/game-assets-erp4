// M1–M4 (ADR-0040 §2.4): evidence list and bytes, the game's image provider setting. M4 step 1 declares them: schemas
// validate requests and an unknown game is refused; every handler then answers 501 NOT_IMPLEMENTED until step 2A
// implements it (仅 m4 分支，合入前删除).
import { AppError, defineRoute, type FrozenRegistry, type ModuleRoute, pageOf, problemResponses } from "@erp4/platform";
import { z } from "zod";
import { Evidence, ImageSettings } from "../contract/schemas.ts";
import { Binary, EvidenceListQuery, ImageSettingsUpdate, settingsHeaders } from "./schemas.ts";

const TAG = "images";
const GAME = "/api/games/:game_id";
const gameParams = z.strictObject({ game_id: z.string() });
const evidenceParams = z.strictObject({ game_id: z.string(), evidence_id: z.string() });

export interface ImagesRouteDeps {
  readonly registry: Pick<FrozenRegistry, "game">;
}

export function imagesRoutes(deps: ImagesRouteDeps): ModuleRoute[] {
  /** Refuses an unknown game, then says the operation is not implemented yet (M4 step 2A). */
  const declared = (request: { params: { game_id: string } }): never => {
    if (deps.registry.game(request.params.game_id) === undefined)
      throw new AppError("GAME_NOT_FOUND", { detail: request.params.game_id });
    throw new AppError("NOT_IMPLEMENTED", { detail: "在 M4 第 2A 步实现" });
  };

  return [
    defineRoute({
      method: "GET",
      url: `${GAME}/image-evidence`,
      schema: {
        operationId: "listImageEvidence",
        tags: [TAG],
        summary: "证据（证据选择器、Job 详情候选）；按 id、Job、根 Job 筛，固定按创建时间倒序；过期的已清理",
        params: gameParams,
        querystring: EvidenceListQuery,
        response: { 200: pageOf(Evidence).meta({ id: "EvidencePage" }), ...problemResponses(404) },
      },
      handler: async (request) => declared(request),
    }),
    defineRoute({
      method: "GET",
      url: `${GAME}/image-evidence/:evidence_id/content`,
      schema: {
        operationId: "getImageEvidenceContent",
        tags: [TAG],
        summary: "证据原图字节",
        params: evidenceParams,
        response: {
          200: { description: "原图", content: { "*/*": { schema: Binary } } },
          ...problemResponses(404, 410),
        },
      },
      handler: async (request) => declared(request),
    }),
    defineRoute({
      method: "GET",
      url: `${GAME}/image-settings`,
      schema: {
        operationId: "getImageSettings",
        tags: [TAG],
        summary: "本游戏的生图供应商设置与可选项（带 ETag）；未设置时 provider 为 null",
        params: gameParams,
        response: { 200: ImageSettings, ...problemResponses(404) },
      },
      handler: async (request) => declared(request),
    }),
    defineRoute({
      method: "PUT",
      url: `${GAME}/image-settings`,
      schema: {
        operationId: "putImageSettings",
        tags: [TAG],
        summary: "设置生图供应商与默认模型（需 If-Match；修订号 +1，写操作记录）",
        params: gameParams,
        headers: settingsHeaders,
        body: ImageSettingsUpdate,
        response: { 200: ImageSettings, ...problemResponses(404, 412, 422, 428) },
      },
      handler: async (request) => declared(request),
    }),
  ];
}
