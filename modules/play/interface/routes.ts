// G8 (tag `games`, owned here with the player declarations, build checks and static hosting, ADR-0012 §2), P1–P3 and
// the gateway W1–W3 (tag `play-gateway`, route group `play-gateway`: the host registers them in their own prefixed
// scope with CORS, ADR-0013 §3, ADR-0029 §3). M4 step 1 declares them: schemas validate requests and an unknown game
// is refused; every handler then answers 501 NOT_IMPLEMENTED until step 2B implements it (仅 m4 分支，合入前删除).
import {
  AppError,
  customMethodPath,
  defineRoute,
  type FrozenRegistry,
  type ModuleRoute,
  pageOf,
  pageParams,
  problemResponses,
} from "@erp4/platform";
import { z } from "zod";
import { PLAY_GATEWAY_GROUP, Player, PlayShare, PlayShareContext, PlayShareCreated } from "../contract/schemas.ts";
import { Binary, gatewayHeaders, PlayShareCreation, PlayShareListQuery, SourceQuery, writeHeaders } from "./schemas.ts";

const SHARES = "/api/games/:game_id/play-shares";
const GATEWAY = "/api/play";
const gameParams = z.strictObject({ game_id: z.string() });
const shareParams = z.strictObject({ game_id: z.string(), share_id: z.string() });
const roleParams = z.strictObject({ role: z.string() });
const noQuery = z.strictObject({});

export interface PlayRouteDeps {
  readonly registry: Pick<FrozenRegistry, "game">;
}

const json = <S extends z.ZodType>(description: string, schema: S) => ({
  description,
  content: { "application/json": { schema } },
});

/** No-store and per-token caching for gateway bytes (ADR-0029 §3). */
const gatewayBytes = {
  description: "字节流（Cache-Control: private, no-store；Vary: Authorization）",
  content: { "*/*": { schema: Binary } },
};

export function playRoutes(deps: PlayRouteDeps): ModuleRoute[] {
  const notYet = (): never => {
    throw new AppError("NOT_IMPLEMENTED", { detail: "在 M4 第 2B 步实现" });
  };
  /** Refuses an unknown game, then says the operation is not implemented yet. */
  const declared = (request: { params: { game_id: string } }): never => {
    if (deps.registry.game(request.params.game_id) === undefined)
      throw new AppError("GAME_NOT_FOUND", { detail: request.params.game_id });
    return notYet();
  };

  return [
    defineRoute({
      method: "GET",
      url: "/api/games/:game_id/players",
      schema: {
        operationId: "listPlayers",
        tags: ["games"],
        summary: "试玩器（试玩、预览）；前端按 product_ids、uses 本地筛",
        params: gameParams,
        querystring: z.strictObject(pageParams),
        response: { 200: pageOf(Player).meta({ id: "PlayerPage" }), ...problemResponses(404) },
      },
      handler: async (request) => declared(request),
    }),
    defineRoute({
      method: "POST",
      url: SHARES,
      schema: {
        operationId: "createPlayShare",
        tags: ["play"],
        summary: "试玩分享 / 预览会话（带 Location）；响应含令牌（只此一次）与后端拼好的 play_url、lan_url",
        params: gameParams,
        headers: writeHeaders,
        body: PlayShareCreation,
        response: { 201: json("已创建（带 Location）", PlayShareCreated), ...problemResponses(404, 409, 422) },
      },
      handler: async (request) => declared(request),
    }),
    defineRoute({
      method: "GET",
      url: SHARES,
      schema: {
        operationId: "listPlayShares",
        tags: ["play"],
        summary: "试玩分享（状态读时算且可筛；用途缺省只 PLAY）",
        params: gameParams,
        querystring: PlayShareListQuery,
        response: { 200: pageOf(PlayShare).meta({ id: "PlaySharePage" }), ...problemResponses(404) },
      },
      handler: async (request) => declared(request),
    }),
    defineRoute({
      method: "POST",
      url: customMethodPath(SHARES, "share_id", "revoke"),
      schema: {
        operationId: "revokePlayShare",
        tags: ["play"],
        summary: "撤销分享",
        params: shareParams,
        headers: writeHeaders,
        response: { 200: PlayShare, ...problemResponses(404, 409) },
      },
      handler: async (request) => declared(request),
    }),
    defineRoute({
      method: "GET",
      url: `${GATEWAY}/share`,
      group: PLAY_GATEWAY_GROUP,
      schema: {
        operationId: "getPlayShareContext",
        tags: [PLAY_GATEWAY_GROUP],
        summary: "试玩器启动取数（凭 Bearer 令牌；令牌决定游戏）：分享、游戏、产品声明、件与来源清单",
        headers: gatewayHeaders,
        querystring: noQuery,
        response: { 200: PlayShareContext, ...problemResponses(404, 410) },
      },
      handler: async () => notYet(),
    }),
    defineRoute({
      method: "GET",
      url: `${GATEWAY}/content`,
      group: PLAY_GATEWAY_GROUP,
      schema: {
        operationId: "getPlayContent",
        tags: [PLAY_GATEWAY_GROUP],
        summary: "分享的件的原件字节（带 ETag）",
        headers: gatewayHeaders,
        querystring: noQuery,
        response: { 200: gatewayBytes, ...problemResponses(404, 410) },
      },
      handler: async () => notYet(),
    }),
    defineRoute({
      method: "GET",
      url: `${GATEWAY}/sources/:role`,
      group: PLAY_GATEWAY_GROUP,
      schema: {
        operationId: "getPlaySourceContent",
        tags: [PLAY_GATEWAY_GROUP],
        summary: "分享的件的来源件原件字节（如关卡读画作）；多件角色按 position 取",
        params: roleParams,
        headers: gatewayHeaders,
        querystring: SourceQuery,
        response: { 200: gatewayBytes, ...problemResponses(404, 410) },
      },
      handler: async () => notYet(),
    }),
  ];
}
