// G8 (tag `games`, owned here with the player declarations, ADR-0012 §2), P1–P3 and the gateway W1–W3 (tag
// `play-gateway`, route group `play-gateway`: the host registers them in their own prefixed scope with CORS, ADR-0013
// §3, ADR-0029 §3). Handlers refuse an unknown game before opening a transaction, open it and call the use cases; the
// gateway's token decides the game, and its answers are never stored and vary by token.
import {
  AppError,
  type BlobRef,
  blobKey,
  customMethodPath,
  type Database,
  defineRoute,
  type ModuleRoute,
  type ObjectStorage,
  type Page,
  type PageQuery,
  pageOf,
  pageParams,
  problemResponses,
  type Tx,
} from "@erp4/platform";
import { z } from "zod";
import type { CreateShareInput } from "../application/commands/create-share.ts";
import type { GatewayToken } from "../application/gateway.ts";
import type { ShareListQuery } from "../application/queries.ts";
import { PLAY_GATEWAY_GROUP, Player, PlayShare, PlayShareContext, PlayShareCreated } from "../contract/schemas.ts";
import { Binary, gatewayHeaders, PlayShareCreation, PlayShareListQuery, SourceQuery, writeHeaders } from "./schemas.ts";

const SHARES = "/api/games/:game_id/play-shares";
const GATEWAY = "/api/play";
const gameParams = z.strictObject({ game_id: z.string() });
const shareParams = z.strictObject({ game_id: z.string(), share_id: z.string() });
const roleParams = z.strictObject({ role: z.string() });
const noQuery = z.strictObject({});

/** The use cases the routes call (bound to the store by module.ts). */
export interface PlayUseCases {
  /** Throws GAME_NOT_FOUND before any transaction is opened. */
  requireGame(gameId: string): void;
  players(gameId: string, query: PageQuery): Page<z.output<typeof Player>>;
  create(tx: Tx, gameId: string, input: CreateShareInput): Promise<z.output<typeof PlayShareCreated>>;
  list(tx: Tx, gameId: string, query: ShareListQuery): Promise<Page<z.output<typeof PlayShare>>>;
  revoke(tx: Tx, gameId: string, shareId: string): Promise<z.output<typeof PlayShare>>;
  /** The token of the `Authorization` header; 404 PLAY_SHARE_NOT_FOUND before any transaction when malformed. */
  token(authorization: string | undefined): GatewayToken;
  context(tx: Tx, token: GatewayToken): Promise<z.output<typeof PlayShareContext>>;
  content(tx: Tx, token: GatewayToken): Promise<BlobRef>;
  source(tx: Tx, token: GatewayToken, role: string, position: number): Promise<BlobRef>;
}

export interface PlayRouteDeps {
  readonly database: Pick<Database, "transaction">;
  readonly storage: Pick<ObjectStorage, "openStream">;
  readonly useCases: PlayUseCases;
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

/** The part of Fastify's reply the gateway's handlers use. */
interface GatewayReply {
  getHeader(name: string): unknown;
  header(name: string, value: string): GatewayReply;
}

/**
 * Gateway answers depend on the token and must never be stored (ADR-0029 §3). `Vary` is appended to, never replaced:
 * the CORS plugin of the group has already added `Origin`.
 */
function privateToToken(reply: GatewayReply): void {
  const vary = reply.getHeader("vary");
  reply
    .header("cache-control", "private, no-store")
    .header("vary", vary === undefined || vary === "" ? "Authorization" : `${String(vary)}, Authorization`);
}

export function playRoutes(deps: PlayRouteDeps): ModuleRoute[] {
  const { database, useCases } = deps;
  /** Refuses an unknown game, then runs `work` in one transaction. */
  const run = <T>(gameId: string, work: (tx: Tx) => Promise<T>): Promise<T> => {
    useCases.requireGame(gameId);
    return database.transaction(work);
  };
  const location = (gameId: string, shareId: string) => `/api/games/${gameId}/play-shares/${shareId}`;

  /** Opens a stored file the gateway resolved. */
  const open = async (file: BlobRef) => {
    const object = await deps.storage.openStream(blobKey(file.sha256));
    if (object === null) throw new AppError("ITEM_CONTENT_MISSING", { detail: `原件 ${file.sha256} 不在对象存储中` });
    // The schema shows the bytes as an OpenAPI binary string; Fastify streams the object's body.
    return object.body as unknown as string;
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
      handler: async (request) => useCases.players(request.params.game_id, request.query),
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
      handler: async (request, reply) => {
        const gameId = request.params.game_id;
        const created = await run(gameId, (tx) => useCases.create(tx, gameId, request.body));
        return reply.code(201).header("location", location(gameId, created.id)).send(created);
      },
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
      handler: async (request) =>
        run(request.params.game_id, (tx) => useCases.list(tx, request.params.game_id, request.query)),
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
      handler: async (request) => {
        const { game_id, share_id } = request.params;
        return run(game_id, (tx) => useCases.revoke(tx, game_id, share_id));
      },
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
      handler: async (request, reply) => {
        privateToToken(reply);
        const token = useCases.token(request.headers.authorization);
        return database.transaction((tx) => useCases.context(tx, token));
      },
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
      handler: async (request, reply) => {
        privateToToken(reply);
        const token = useCases.token(request.headers.authorization);
        const file = await database.transaction((tx) => useCases.content(tx, token));
        const body = await open(file);
        return reply
          .type(file.media_type)
          .header("content-length", file.size_bytes)
          .header("etag", `"${file.sha256}"`)
          .send(body);
      },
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
      handler: async (request, reply) => {
        privateToToken(reply);
        const token = useCases.token(request.headers.authorization);
        const file = await database.transaction((tx) =>
          useCases.source(tx, token, request.params.role, request.query.position),
        );
        const body = await open(file);
        return reply
          .type(file.media_type)
          .header("content-length", file.size_bytes)
          .header("etag", `"${file.sha256}"`)
          .send(body);
      },
    }),
  ];
}
