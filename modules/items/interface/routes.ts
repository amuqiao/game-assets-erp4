// I2–I7, I11 and L2 (ADR-0040 §2.3): item queries and counts, an item, its lineage, content and report, importing
// items, and reading a grade ladder. Routes parse and open transactions; the use cases decide.
import {
  AppError,
  type BlobRef,
  blobKey,
  clientHeaders,
  collectionMethodPath,
  type Database,
  defineRoute,
  type ModuleRoute,
  multipartBody,
  type ObjectStorage,
  type ObjectStream,
  type Page,
  pageOf,
  problemResponses,
  type Tx,
} from "@erp4/platform";
import { REPORT_MEDIA_TYPE } from "@erp4/sdk";
import { z } from "zod";
import type { ImportRequest, PreparedImport } from "../application/import-item.ts";
import type { ItemDetail } from "../application/queries.ts";
import { ItemQuery, ItemRow } from "../contract/schemas.ts";
import { contentDisposition, downloadName } from "../domain/file-name.ts";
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

/** The use cases the routes call (bound to their stores by module.ts; http tests pass fakes). */
export interface ItemsUseCases {
  /** Throws GAME_NOT_FOUND before any transaction is opened. */
  requireGame(gameId: string): void;
  search(tx: Tx, gameId: string, query: z.output<typeof ItemQuery>): Promise<Page<ItemRow>>;
  count(tx: Tx, gameId: string, query: z.output<typeof ItemCountQuery>): Promise<z.output<typeof ItemCounts>>;
  get(tx: Tx, gameId: string, itemId: string): Promise<ItemDetail>;
  lineage(tx: Tx, gameId: string, itemId: string): Promise<z.output<typeof ItemLineage>>;
  file(
    tx: Tx,
    gameId: string,
    itemId: string,
    kind: "content" | "report",
  ): Promise<{ id: string; title: string; file: BlobRef }>;
  ladder(tx: Tx, gameId: string, productId: string): Promise<{ view: z.output<typeof GradeLadder>; etag: string }>;
  prepareImport(tx: Tx, request: ImportRequest): Promise<PreparedImport>;
  commitImport(tx: Tx, request: ImportRequest, prepared: PreparedImport): Promise<{ id: string; created: boolean }>;
}

export interface ItemsRouteDeps {
  readonly database: Pick<Database, "transaction">;
  readonly storage: Pick<ObjectStorage, "openStream" | "putBlob">;
  readonly useCases: ItemsUseCases;
  /** Largest file part `items:import` accepts (bytes). */
  readonly importMaxBytes: number;
}

/** Weak comparison (RFC 9110 §13.1.2): `*` or any listed tag equal to the current one, `W/` ignored. */
function notChanged(header: string | undefined, etag: string): boolean {
  if (header === undefined) return false;
  return header
    .split(",")
    .map((tag) => tag.trim().replace(/^W\//, ""))
    .some((tag) => tag === "*" || tag === etag);
}

type Download =
  | { readonly etag: string; readonly unchanged: true }
  | {
      readonly etag: string;
      readonly unchanged: false;
      readonly media_type: string;
      readonly size_bytes: number;
      readonly disposition: string;
      readonly object: ObjectStream;
    };

/** I6 / I7: the stored file of the item, or "unchanged" when `If-None-Match` names its digest. */
async function download(
  deps: ItemsRouteDeps,
  params: { game_id: string; item_id: string },
  ifNoneMatch: string | undefined,
  kind: "content" | "report",
): Promise<Download> {
  deps.useCases.requireGame(params.game_id);
  const { id, title, file } = await deps.database.transaction((tx) =>
    deps.useCases.file(tx, params.game_id, params.item_id, kind),
  );
  const etag = `"${file.sha256}"`;
  if (notChanged(ifNoneMatch, etag)) return { etag, unchanged: true };
  const object = await deps.storage.openStream(blobKey(file.sha256));
  if (object === null) throw new AppError("ITEM_CONTENT_MISSING", { detail: `原件 ${file.sha256} 不在对象存储中` });
  return {
    etag,
    unchanged: false,
    media_type: file.media_type,
    size_bytes: file.size_bytes,
    disposition: contentDisposition(downloadName(title, id, file.media_type, kind), id, file.media_type),
    object,
  };
}

/** Content never changes for a digest: cache it for good (ADR-0018 §2). */
const IMMUTABLE = "private, max-age=31536000, immutable";

export function itemsRoutes(deps: ItemsRouteDeps): ModuleRoute[] {
  const { database, useCases } = deps;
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
      handler: async (request) => {
        useCases.requireGame(request.params.game_id);
        return database.transaction((tx) => useCases.search(tx, request.params.game_id, request.body));
      },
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
      handler: async (request) => {
        useCases.requireGame(request.params.game_id);
        return database.transaction((tx) => useCases.count(tx, request.params.game_id, request.body));
      },
    }),
    defineRoute({
      method: "POST",
      url: collectionMethodPath(ITEMS, "import"),
      preValidation: multipartBody(deps.importMaxBytes),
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
      handler: async (request, reply) => {
        const gameId = request.params.game_id;
        useCases.requireGame(gameId);
        const form = request.body as z.output<typeof ItemImportForm>;
        const importRequest = {
          game_id: gameId,
          metadata: form.metadata,
          content: form.content,
          report: form.report ?? null,
        };
        // Ledger first (committed), then the objects, then the item (ADR-0018 §1).
        const prepared = await database.transaction((tx) => useCases.prepareImport(tx, importRequest));
        await deps.storage.putBlob(importRequest.content.bytes, importRequest.content.media_type);
        if (importRequest.report !== null)
          await deps.storage.putBlob(importRequest.report.bytes, importRequest.report.media_type);
        const { item, created } = await database.transaction(async (tx) => {
          const outcome = await useCases.commitImport(tx, importRequest, prepared);
          return { item: await useCases.get(tx, gameId, outcome.id), created: outcome.created };
        });
        return reply
          .code(created ? 201 : 200)
          .header("location", `/api/games/${gameId}/items/${item.id}`)
          .send(item);
      },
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
      handler: async (request) => {
        useCases.requireGame(request.params.game_id);
        return database.transaction((tx) => useCases.get(tx, request.params.game_id, request.params.item_id));
      },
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
      handler: async (request) => {
        useCases.requireGame(request.params.game_id);
        return database.transaction((tx) => useCases.lineage(tx, request.params.game_id, request.params.item_id));
      },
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
      handler: async (request, reply) => {
        const file = await download(deps, request.params, request.headers["if-none-match"], "content");
        reply.header("etag", file.etag).header("cache-control", IMMUTABLE);
        if (file.unchanged) return reply.code(304).send();
        return reply
          .type(file.media_type)
          .header("content-length", file.size_bytes)
          .header("content-disposition", file.disposition)
          .send(file.object.body);
      },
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
      handler: async (request, reply) => {
        const file = await download(deps, request.params, request.headers["if-none-match"], "report");
        reply.header("etag", file.etag).header("cache-control", IMMUTABLE);
        if (file.unchanged) return reply.code(304).send();
        return reply
          .type(file.media_type)
          .header("content-length", file.size_bytes)
          .header("content-disposition", file.disposition)
          .send(file.object.body);
      },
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
      handler: async (request, reply) => {
        useCases.requireGame(request.params.game_id);
        const { view, etag } = await database.transaction((tx) =>
          useCases.ladder(tx, request.params.game_id, request.params.product_id),
        );
        return reply.header("etag", etag).send(view);
      },
    }),
  ];
}
