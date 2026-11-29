// G1–G4 and G9 (ADR-0040 §2.1): registry lists, page/page_size only, declaration order. G4 and G9 are declared ahead of
// their implementation (M2 step 1) and answer NOT_IMPLEMENTED until M2 step 3.
import {
  AppError,
  type Database,
  defineRoute,
  type FrozenRegistry,
  type ModuleRoute,
  pageOf,
  pageParams,
  problemResponses,
} from "@erp4/platform";
import { z } from "zod";
import type { JobCatalog, ProductRegistrations } from "../application/ports.ts";
import { listGames, listJobTypes, listProducts } from "../application/queries.ts";
import { ErrorCode, Game, JobType, Preset, Product } from "../application/views.ts";

const TAG = "games";
const gameParams = z.strictObject({ game_id: z.string() });
const pageQuery = z.strictObject(pageParams);

export interface GamesRouteDeps {
  readonly registry: FrozenRegistry;
  readonly database: Pick<Database, "transaction">;
  readonly registrations: ProductRegistrations;
  readonly catalog: JobCatalog;
}

/** Until M2 step 3: the route is declared, its query is not. */
async function notImplemented(): Promise<never> {
  throw new AppError("NOT_IMPLEMENTED");
}

export function gamesRoutes(deps: GamesRouteDeps): ModuleRoute[] {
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
        summary: "产品与属性声明（停用的产品也返回）",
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
      handler: notImplemented,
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
      handler: notImplemented,
    }),
  ];
}
