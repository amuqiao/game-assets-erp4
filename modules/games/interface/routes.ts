// G1–G4, G9 (ADR-0040 §2.1): registry lists, page/page_size only, declaration order. G10–G11: game tools (ADR-0027
// §8), listed like registry data and called with `:call` (a read-only POST: computes, stores nothing).
import {
  clientHeaders,
  customMethodPath,
  type Database,
  defineRoute,
  type FrozenRegistry,
  type Logger,
  type ModuleRoute,
  pageOf,
  pageParams,
  problemResponses,
} from "@erp4/platform";
import { z } from "zod";
import type { JobCatalog, ProductRegistrations } from "../application/ports.ts";
import { listErrorCodes, listGames, listJobTypes, listPresets, listProducts } from "../application/queries.ts";
import { callTool, listTools, toolCatalog } from "../application/tools.ts";
import { ErrorCode, Game, JobType, Preset, Product, Tool, ToolCall, ToolResult } from "../application/views.ts";

const TAG = "games";
const gameParams = z.strictObject({ game_id: z.string() });
const pageQuery = z.strictObject(pageParams);
const toolParams = z.strictObject({ game_id: z.string(), tool_name: z.string() });

export interface GamesRouteDeps {
  readonly registry: FrozenRegistry;
  readonly database: Pick<Database, "transaction">;
  readonly registrations: ProductRegistrations;
  readonly catalog: JobCatalog;
  readonly logger: Logger;
}

export function gamesRoutes(deps: GamesRouteDeps): ModuleRoute[] {
  const tools = toolCatalog(deps.registry);
  return [
    defineRoute({
      method: "GET",
      url: "/api/games",
      schema: {
        operationId: "listGames",
        tags: [TAG],
        summary: "游戏（顶栏切游戏）",
        querystring: pageQuery,
        response: { 200: pageOf(Game).meta({ id: "GamePage" }), ...problemResponses() },
      },
      handler: async (request) => listGames(deps.registry, request.query),
    }),
    defineRoute({
      method: "GET",
      url: "/api/games/:game_id/products",
      schema: {
        operationId: "listProducts",
        tags: [TAG],
        summary: "产品与属性声明（代码里不再声明、待删除或改名的登记产品也返回，带 pending）",
        params: gameParams,
        querystring: pageQuery,
        response: { 200: pageOf(Product).meta({ id: "ProductPage" }), ...problemResponses(404) },
      },
      handler: async (request) =>
        deps.database.transaction((tx) =>
          listProducts(tx, deps.registry, deps.registrations, request.params.game_id, request.query),
        ),
    }),
    defineRoute({
      method: "GET",
      url: "/api/games/:game_id/job-types",
      schema: {
        operationId: "listJobTypes",
        tags: [TAG],
        summary: "Job 类型（本游戏与平台的，含参数 schema 与内嵌偏好）",
        params: gameParams,
        querystring: pageQuery,
        response: { 200: pageOf(JobType).meta({ id: "JobTypePage" }), ...problemResponses(404) },
      },
      handler: async (request) => listJobTypes(deps.registry, deps.catalog, request.params.game_id, request.query),
    }),
    defineRoute({
      method: "GET",
      url: "/api/games/:game_id/presets",
      schema: {
        operationId: "listPresets",
        tags: [TAG],
        summary: "预设（快捷生产、预填）",
        params: gameParams,
        querystring: pageQuery,
        response: { 200: pageOf(Preset).meta({ id: "PresetPage" }), ...problemResponses(404) },
      },
      handler: async (request) => listPresets(deps.registry, request.params.game_id, request.query),
    }),
    defineRoute({
      method: "GET",
      url: "/api/games/:game_id/error-codes",
      schema: {
        operationId: "listErrorCodes",
        tags: [TAG],
        summary: "错误码（平台、模块与本游戏的；失败码说明）",
        params: gameParams,
        querystring: pageQuery,
        response: { 200: pageOf(ErrorCode).meta({ id: "ErrorCodePage" }), ...problemResponses(404) },
      },
      handler: async (request) => listErrorCodes(deps.registry, request.params.game_id, request.query),
    }),
    defineRoute({
      method: "GET",
      url: "/api/games/:game_id/tools",
      schema: {
        operationId: "listTools",
        tags: [TAG],
        summary: "工具（游戏声明的纯计算，含入参与出参的 JSON Schema）",
        params: gameParams,
        querystring: pageQuery,
        response: { 200: pageOf(Tool).meta({ id: "ToolPage" }), ...problemResponses(404) },
      },
      handler: async (request) => listTools(tools, request.params.game_id, request.query),
    }),
    defineRoute({
      method: "POST",
      url: customMethodPath("/api/games/:game_id/tools", "tool_name", "call"),
      schema: {
        operationId: "callTool",
        tags: [TAG],
        summary: "调用工具（同步计算，不存任何东西）",
        params: toolParams,
        headers: clientHeaders,
        body: ToolCall,
        response: { 200: ToolResult, ...problemResponses(404, 422) },
      },
      handler: async (request) =>
        callTool({ ...deps, tools }, request.params.game_id, request.params.tool_name, request.body.input),
    }),
  ];
}
