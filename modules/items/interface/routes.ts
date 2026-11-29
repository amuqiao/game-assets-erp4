// I2–I7, I11 and L2 (ADR-0040 §2.3): item queries and counts, an item, its lineage, content and report, importing
// items, and reading a grade ladder. Contract first (M2 step 1): every handler answers NOT_IMPLEMENTED until the use
// cases land in M2 step 2.
import {
  AppError,
  clientHeaders,
  collectionMethodPath,
  defineRoute,
  type ModuleRoute,
  pageOf,
  problemResponses,
} from "@erp4/platform";
import { REPORT_MEDIA_TYPE } from "@erp4/sdk";
import { z } from "zod";
import { ItemQuery, ItemRow } from "../contract/schemas.ts";
import {
  Binary,
  GradeLadder,
  Item,
  ItemCountQuery,
  ItemCounts,
  ItemImportForm,
  ItemLineage,
  ReportDocument,
} from "./schemas.ts";

const TAG = "items";
const ITEMS = "/api/games/:game_id/items";
const gameParams = z.strictObject({ game_id: z.string() });
const itemParams = z.strictObject({ game_id: z.string(), item_id: z.string() });
/** Download GETs answer `304` when `If-None-Match` names the current digest. */
const conditionalHeaders = z.looseObject({ "if-none-match": z.string().optional() });
const notModified = { 304: { description: "未修改（If-None-Match 命中）" } };

/** Until M2 step 2: the route is declared, its use case is not. */
async function notImplemented(): Promise<never> {
  throw new AppError("NOT_IMPLEMENTED");
}

export function itemsRoutes(): ModuleRoute[] {
  return [
    defineRoute({
      method: "POST",
      url: collectionMethodPath(ITEMS, "search"),
      schema: {
        operationId: "searchItems",
        tags: [TAG],
        summary: "查询件（素材库、选件器、按 id 批量读、派生件、Job 产出；只读）",
        params: gameParams,
        headers: clientHeaders,
        body: ItemQuery,
        response: { 200: pageOf(ItemRow).meta({ id: "ItemRowPage" }), ...problemResponses(404, 422) },
      },
      handler: notImplemented,
    }),
    defineRoute({
      method: "POST",
      url: collectionMethodPath(ITEMS, "count"),
      schema: {
        operationId: "countItems",
        tags: [TAG],
        summary: "按产品或档位计数件（只读）",
        params: gameParams,
        headers: clientHeaders,
        body: ItemCountQuery,
        response: { 200: ItemCounts, ...problemResponses(404, 422) },
      },
      handler: notImplemented,
    }),
    defineRoute({
      method: "POST",
      url: collectionMethodPath(ITEMS, "import"),
      schema: {
        operationId: "importItem",
        tags: [TAG],
        summary: "导入件（CLI、测试与种子；同导入键同内容返回已有的件）",
        params: gameParams,
        headers: clientHeaders,
        body: { content: { "multipart/form-data": { schema: ItemImportForm } } },
        response: {
          200: { description: "同导入键、同内容：已有的件", content: { "application/json": { schema: Item } } },
          201: { description: "新导入的件", content: { "application/json": { schema: Item } } },
          ...problemResponses(404, 409, 413, 422),
        },
      },
      handler: notImplemented,
    }),
    defineRoute({
      method: "GET",
      url: `${ITEMS}/:item_id`,
      schema: {
        operationId: "getItem",
        tags: [TAG],
        summary: "件详情（已删的件仍可读）",
        params: itemParams,
        response: { 200: Item, ...problemResponses(404) },
      },
      handler: notImplemented,
    }),
    defineRoute({
      method: "GET",
      url: `${ITEMS}/:item_id/lineage`,
      schema: {
        operationId: "getItemLineage",
        tags: [TAG],
        summary: "来源链（最上游到本件）",
        params: itemParams,
        response: { 200: ItemLineage, ...problemResponses(404) },
      },
      handler: notImplemented,
    }),
    defineRoute({
      method: "GET",
      url: `${ITEMS}/:item_id/content`,
      schema: {
        operationId: "getItemContent",
        tags: [TAG],
        summary: "原件字节（查看、下载、缩略图）；ETag 为 sha256",
        params: itemParams,
        headers: conditionalHeaders,
        response: {
          200: { description: "原件", content: { "*/*": { schema: Binary } } },
          ...notModified,
          ...problemResponses(404),
        },
      },
      handler: notImplemented,
    }),
    defineRoute({
      method: "GET",
      url: `${ITEMS}/:item_id/report`,
      schema: {
        operationId: "getItemReport",
        tags: [TAG],
        summary: "报告字节；媒体类型为 application/vnd.erp4.report+json 时内容是 ReportDocument",
        params: itemParams,
        headers: conditionalHeaders,
        response: {
          200: {
            description: "报告",
            content: { [REPORT_MEDIA_TYPE]: { schema: ReportDocument }, "*/*": { schema: Binary } },
          },
          ...notModified,
          ...problemResponses(404),
        },
      },
      handler: notImplemented,
    }),
    defineRoute({
      method: "GET",
      url: "/api/games/:game_id/grade-ladders/:product_id",
      schema: {
        operationId: "getGradeLadder",
        tags: [TAG],
        summary: "档位阶梯（无阶梯时 source = NONE）；ETag 用于保存",
        params: z.strictObject({ game_id: z.string(), product_id: z.string() }),
        response: { 200: GradeLadder, ...problemResponses(404) },
      },
      handler: notImplemented,
    }),
  ];
}
