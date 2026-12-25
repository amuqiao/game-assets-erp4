// I2–I11, L1–L5 (ADR-0040 §2.3) and D1 (§2.11): item queries and counts, an item, its lineage, content and report,
// deleting items, importing items, reading and editing grade ladders, and the dev clear. Routes parse and open
// transactions; the use cases decide. I10 exports the originals of chosen items as an `items.export` Job.

import { JobSchema, type JobView, jobBody } from "@erp4/jobs";
import {
  AppError,
  BATCH_LIMIT,
  type BatchItemResult,
  BatchResult,
  type BlobRef,
  batchResults,
  blobKey,
  checkBatchLimit,
  clientHeaders,
  collectionMethodPath,
  customMethodPath,
  type Database,
  defineRoute,
  type ErrorRegistry,
  type ItemOutcome,
  idempotencyKeyHeader,
  type ModuleRoute,
  multipartBody,
  type ObjectStorage,
  type Page,
  pageOf,
  problemResponses,
  type RangeRequest,
  requireContext,
  sendRanged,
  type Tx,
} from "@erp4/platform";
import { REPORT_MEDIA_TYPE } from "@erp4/sdk";
import { z } from "zod";
import type { ImportRequest, PreparedImport } from "../application/import-item.ts";
import type { ItemDetail } from "../application/queries.ts";
import { ItemQuery, ItemReviewDecision, ItemRow } from "../contract/schemas.ts";
import { contentDisposition, downloadName } from "../domain/file-name.ts";
import {
  Binary,
  GradeLadder,
  GradeLadderListQuery,
  GradeLadderPreview,
  GradeLadderPreviewRequest,
  GradeLadderUpdate,
  Item,
  ItemBatch,
  ItemCountQuery,
  ItemCounts,
  ItemExport,
  ItemImportForm,
  ItemLineage,
  ItemsClear,
  ItemsCleared,
  ReportDocument,
} from "./schemas.ts";

const TAG = "items";
const ITEMS = "/api/games/:game_id/items";
const LADDERS = "/api/games/:game_id/grade-ladders";
const gameParams = z.strictObject({ game_id: z.string() });
const itemParams = z.strictObject({ game_id: z.string(), item_id: z.string() });
const ladderParams = z.strictObject({ game_id: z.string(), product_id: z.string() });
/** Ladder writes carry the ETag of L2 (ADR-0009): missing 428, stale 412 (the use case judges). */
const ladderWriteHeaders = clientHeaders.extend({ "if-match": z.string().optional() });
/** D1 is the CLI's only (ADR-0040 §5.2 `dev`). */
const devHeaders = z.looseObject({ "x-client": z.enum(["CLI"]) });

type Ladder = z.output<typeof GradeLadder>;
/** Download GETs answer `304` when `If-None-Match` names the current digest. */
const conditionalHeaders = z.looseObject({
  "if-none-match": z.string().optional(),
  range: z.string().optional(),
  "if-range": z.string().optional(),
});
const notModified = { 304: { description: "未修改（If-None-Match 命中）" } };
const partialDescription = "单个字节区间（Range；Content-Range 给出区间与总长）";
const partial = { 206: { description: partialDescription, content: { "*/*": { schema: Binary } } } };

/** The use cases the routes call (bound to their stores by module.ts; http tests pass fakes). */
export interface ItemsUseCases {
  /** Throws GAME_NOT_FOUND before any transaction is opened. */
  requireGame(gameId: string): void;
  review(tx: Tx, gameId: string, itemId: string, input: z.output<typeof ItemReviewDecision>): Promise<void>;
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
  ladder(tx: Tx, gameId: string, productId: string): Promise<{ view: Ladder; etag: string }>;
  prepareImport(tx: Tx, request: ImportRequest): Promise<PreparedImport>;
  commitImport(tx: Tx, request: ImportRequest, prepared: PreparedImport): Promise<{ id: string; created: boolean }>;
  /** I8 (M5 2B). */
  deleteItem(tx: Tx, gameId: string, itemId: string): Promise<void>;
  /** I9 (M5 2B): one outcome per id, in request order, each in its own savepoint. */
  deleteItems(tx: Tx, gameId: string, itemIds: readonly string[]): Promise<ItemOutcome<undefined>[]>;
  /** L1 (M5 2C). */
  ladders(tx: Tx, gameId: string, query: z.output<typeof GradeLadderListQuery>): Promise<Page<Ladder>>;
  /** L3 (M5 2C). */
  saveLadder(
    tx: Tx,
    gameId: string,
    productId: string,
    input: { ifMatch: string | undefined; grades: z.output<typeof GradeLadderUpdate>["grades"] },
  ): Promise<{ view: Ladder; etag: string }>;
  /** L4 (M5 2C). */
  resetLadder(
    tx: Tx,
    gameId: string,
    productId: string,
    ifMatch: string | undefined,
  ): Promise<{ view: Ladder; etag: string }>;
  /** L5 (M5 2C). */
  previewLadder(
    tx: Tx,
    gameId: string,
    productId: string,
    request: z.output<typeof GradeLadderPreviewRequest>,
  ): Promise<z.output<typeof GradeLadderPreview>>;
  /** I10 (M5 2E): the admitted export Job, or the one the same idempotency key admitted before. */
  exportItems(
    tx: Tx,
    gameId: string,
    request: z.output<typeof ItemExport> & { idempotencyKey: string | undefined },
  ): Promise<{ job: JobView; replayed: boolean }>;
  /** D1 (M5 2E). */
  clearItems(tx: Tx, gameId: string, request: z.output<typeof ItemsClear>): Promise<z.output<typeof ItemsCleared>>;
}

export interface ItemsRouteDeps {
  readonly database: Pick<Database, "transaction">;
  /** Maps the failed items of a batch to their problems (207). */
  readonly errors: ErrorRegistry;
  readonly storage: Pick<ObjectStorage, "openStream" | "putBlob">;
  readonly useCases: ItemsUseCases;
  /**
   * File limits of `items:import` (ADR-0042 §7): the content part by the product named in `metadata` (which must come
   * first), the report part by the default limit; `ceiling` is the largest of them all.
   */
  readonly importLimits: {
    readonly ceiling: number;
    content(gameId: string, productId: string): number;
    report: number;
  };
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
      readonly sha256: string;
    };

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
  return {
    etag,
    unchanged: false,
    media_type: file.media_type,
    size_bytes: file.size_bytes,
    disposition: contentDisposition(downloadName(title, id, file.media_type, kind), id, file.media_type),
    sha256: file.sha256,
  };
}

/** 304 on a matching `If-None-Match` (before any `Range`, RFC 9110 §13.2.2), else the object as 200 / 206 / 416. */
async function sendDownload(
  deps: ItemsRouteDeps,
  request: RangeRequest & { params: { game_id: string; item_id: string } },
  reply: Parameters<typeof sendRanged>[1],
  kind: "content" | "report",
): ReturnType<typeof sendRanged> {
  const file = await download(
    deps,
    request.params,
    (request.headers as { "if-none-match"?: string })["if-none-match"],
    kind,
  );
  reply.header("etag", file.etag).header("cache-control", IMMUTABLE);
  if (file.unchanged) return reply.code(304).send();
  reply.type(file.media_type).header("content-disposition", file.disposition);
  return sendRanged(request, reply, {
    etag: file.etag,
    size_bytes: file.size_bytes,
    open: (range) => deps.storage.openStream(blobKey(file.sha256), range),
    missing: () => new AppError("ITEM_CONTENT_MISSING", { detail: `原件 ${file.sha256} 不在对象存储中` }),
  });
}

/**
 * The product a form's `metadata` field names, or undefined when it has not been read yet. Malformed metadata names no
 * product: the default limit applies and the body schema reports the field.
 */
function productOfMetadata(metadata: unknown): string | undefined {
  if (typeof metadata !== "string") return undefined;
  try {
    const parsed: unknown = JSON.parse(metadata);
    const id = typeof parsed === "object" && parsed !== null ? (parsed as { product_id?: unknown }).product_id : null;
    return typeof id === "string" ? id : "";
  } catch {
    return "";
  }
}

/** Content never changes for a digest: cache it for good (ADR-0018 §2). */
const IMMUTABLE = "private, max-age=31536000, immutable";

export function itemsRoutes(deps: ItemsRouteDeps): ModuleRoute[] {
  const { database, useCases } = deps;
  const ladderRoute = (request: { params: z.output<typeof ladderParams> }) => {
    useCases.requireGame(request.params.game_id);
    return request.params;
  };
  return [
    defineRoute({
      method: "PUT",
      url: `${ITEMS}/:item_id/review`,
      schema: {
        operationId: "reviewItem",
        tags: [TAG],
        summary: "人工采用、退修或淘汰一个候选",
        params: itemParams,
        headers: clientHeaders,
        body: ItemReviewDecision,
        response: { 204: { description: "已记录审核决定" }, ...problemResponses(404, 409, 422) },
      },
      handler: async (request, reply) => {
        useCases.requireGame(request.params.game_id);
        await database.transaction((tx) =>
          useCases.review(tx, request.params.game_id, request.params.item_id, request.body),
        );
        return reply.code(204).send();
      },
    }),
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
      preValidation: multipartBody({
        ceiling: deps.importLimits.ceiling,
        limitFor: (fieldname, fields, request) => {
          if (fieldname !== "content") return deps.importLimits.report;
          const productId = productOfMetadata(fields.metadata);
          if (productId === undefined)
            throw new AppError("INVALID_REQUEST", {
              errors: [
                { pointer: "/metadata", code: "REQUIRED", message: "metadata 须是表单的第一个字段，在文件之前" },
              ],
            });
          return deps.importLimits.content((request.params as { game_id: string }).game_id, productId);
        },
      }),
      schema: {
        operationId: "importItem",
        tags: [TAG],
        summary:
          "导入件（metadata 须在文件之前；原件上限按产品；MEASURED 属性由服务端量出；同导入键同内容返回已有的件）",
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
          ...partial,
          ...notModified,
          ...problemResponses(404, 416),
        },
      },
      handler: (request, reply) => sendDownload(deps, request, reply, "content"),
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
          206: {
            description: partialDescription,
            content: { [REPORT_MEDIA_TYPE]: { schema: ReportDocument }, "*/*": { schema: Binary } },
          },

          ...notModified,
          ...problemResponses(404, 416),
        },
      },
      handler: (request, reply) => sendDownload(deps, request, reply, "report"),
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
    defineRoute({
      method: "DELETE",
      url: `${ITEMS}/:item_id`,
      schema: {
        operationId: "deleteItem",
        tags: [TAG],
        summary: "删除件进回收站（被引用时 409 并列出持有者；删除代次 +1）",
        params: itemParams,
        headers: clientHeaders,
        response: { 204: { description: "已删除" }, ...problemResponses(404, 409) },
      },
      handler: async (request, reply) => {
        useCases.requireGame(request.params.game_id);
        await database.transaction((tx) => useCases.deleteItem(tx, request.params.game_id, request.params.item_id));
        return reply.code(204).send();
      },
    }),
    defineRoute({
      method: "POST",
      url: collectionMethodPath(ITEMS, "batch-delete"),
      schema: {
        operationId: "batchDeleteItems",
        tags: [TAG],
        summary: "批量删除件（一个事务，每项一个保存点；同批先删产物后删来源；逐项结果）",
        params: gameParams,
        headers: clientHeaders,
        body: ItemBatch,
        response: {
          207: { description: "逐项结果", content: { "application/json": { schema: BatchResult } } },
          ...problemResponses(404),
        },
      },
      handler: async (request, reply) => {
        const gameId = request.params.game_id;
        useCases.requireGame(gameId);
        const ids = request.body.item_ids;
        checkBatchLimit(ids.length, BATCH_LIMIT);
        const results: BatchItemResult<undefined>[] = await database.transaction(async (tx) =>
          batchResults(ids, await useCases.deleteItems(tx, gameId, ids), {
            errors: deps.errors,
            requestId: requireContext().request_id,
            status: 204,
          }),
        );
        return reply.code(207).send({ results });
      },
    }),
    defineRoute({
      method: "POST",
      url: collectionMethodPath(ITEMS, "export"),
      schema: {
        operationId: "exportItems",
        tags: [TAG],
        summary: "导出原件、所选渲染图或模型交接包（Job；完成后经 Job 文件下载）",
        params: gameParams,
        headers: clientHeaders.extend({ "idempotency-key": idempotencyKeyHeader }),
        body: ItemExport,
        response: {
          200: {
            description: "同一幂等键与参数的重放（带 Idempotency-Replayed）",
            content: { "application/json": { schema: JobSchema } },
          },
          202: { description: "已受理", content: { "application/json": { schema: JobSchema } } },
          ...problemResponses(404, 409, 422),
        },
      },
      handler: async (request, reply) => {
        const gameId = request.params.game_id;
        useCases.requireGame(gameId);
        const { job, replayed } = await database.transaction((tx) =>
          useCases.exportItems(tx, gameId, {
            ...request.body,
            idempotencyKey: request.headers["idempotency-key"],
          }),
        );
        reply.header("location", `/api/games/${gameId}/jobs/${job.id}`);
        if (replayed) return reply.code(200).header("idempotency-replayed", "true").send(jobBody(job));
        return reply.code(202).send(jobBody(job));
      },
    }),
    defineRoute({
      method: "POST",
      url: collectionMethodPath(ITEMS, "clear"),
      schema: {
        operationId: "clearItems",
        tags: ["dev"],
        summary: "开发命令：物理清空某产品的全部件（有任何持有者整体拒绝）",
        params: gameParams,
        headers: devHeaders,
        body: ItemsClear,
        response: { 200: ItemsCleared, ...problemResponses(404, 409, 422) },
      },
      handler: async (request) => {
        useCases.requireGame(request.params.game_id);
        return database.transaction((tx) => useCases.clearItems(tx, request.params.game_id, request.body));
      },
    }),
    defineRoute({
      method: "GET",
      url: LADDERS,
      schema: {
        operationId: "listGradeLadders",
        tags: [TAG],
        summary: "各产品的档位阶梯（产品列表的档位来源列；固定按产品 id）",
        params: gameParams,
        querystring: GradeLadderListQuery,
        response: { 200: pageOf(GradeLadder).meta({ id: "GradeLadderPage" }), ...problemResponses(404) },
      },
      handler: async (request) => {
        useCases.requireGame(request.params.game_id);
        return database.transaction((tx) => useCases.ladders(tx, request.params.game_id, request.query));
      },
    }),
    defineRoute({
      method: "PUT",
      url: `${LADDERS}/:product_id`,
      schema: {
        operationId: "saveGradeLadder",
        tags: [TAG],
        summary: "保存档位阶梯（整体覆盖，需 If-Match；同事务重判该产品全部件，含已删）",
        params: ladderParams,
        headers: ladderWriteHeaders,
        body: GradeLadderUpdate,
        response: { 200: GradeLadder, ...problemResponses(404, 412, 422, 428) },
      },
      handler: async (request, reply) => {
        const { game_id, product_id } = ladderRoute(request);
        const { view, etag } = await database.transaction((tx) =>
          useCases.saveLadder(tx, game_id, product_id, {
            ifMatch: request.headers["if-match"],
            grades: request.body.grades,
          }),
        );
        return reply.header("etag", etag).send(view);
      },
    }),
    defineRoute({
      method: "DELETE",
      url: `${LADDERS}/:product_id`,
      schema: {
        operationId: "resetGradeLadder",
        tags: [TAG],
        summary: "回到代码默认（需 If-Match；同事务重判；返回重判后的阶梯）",
        params: ladderParams,
        headers: ladderWriteHeaders,
        response: { 200: GradeLadder, ...problemResponses(404, 409, 412, 428) },
      },
      handler: async (request, reply) => {
        const { game_id, product_id } = ladderRoute(request);
        const { view, etag } = await database.transaction((tx) =>
          useCases.resetLadder(tx, game_id, product_id, request.headers["if-match"]),
        );
        return reply.header("etag", etag).send(view);
      },
    }),
    defineRoute({
      method: "POST",
      url: customMethodPath(LADDERS, "product_id", "preview"),
      schema: {
        operationId: "previewGradeLadder",
        tags: [TAG],
        summary: "试算阶梯：新旧各档件数与变档样本（只读，不落库）",
        params: ladderParams,
        headers: clientHeaders,
        body: GradeLadderPreviewRequest,
        response: { 200: GradeLadderPreview, ...problemResponses(404, 422) },
      },
      handler: async (request) => {
        const { game_id, product_id } = ladderRoute(request);
        return database.transaction((tx) => useCases.previewLadder(tx, game_id, product_id, request.body));
      },
    }),
  ];
}
