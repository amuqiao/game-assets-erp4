// U1–U4 (ADR-0040 §2.9, ADR-0021 §3–§4): the audit records with their read-time changes, their export (a download
// GET streamed from a REPEATABLE READ snapshot, refused over the bound before any byte is written) and the per-game
// retention settings. The behaviour arrives with M5 2D: the routes are the contract (roadmap M5 step 1).
import {
  arrayParam,
  clientHeaders,
  defineRoute,
  type ModuleRoute,
  ObjectKindSchema,
  pageOf,
  pageParams,
  problemResponses,
  RequestSourceSchema,
  ScopeSchema,
  sortParam,
} from "@erp4/platform";
import { z } from "zod";
import { AuditActionSchema, AuditExportFormatSchema, AuditRecord, AuditSettings } from "../contract/schemas.ts";

const TAG = "audit";
const GAME = "/api/games/:game_id";
const gameParams = z.strictObject({ game_id: z.string() });
const dateTime = z.iso.datetime();

/** The filters U1 and U2 share. */
const filters = {
  scope: ScopeSchema.default("GAME"),
  occurred_at_from: dateTime.optional(),
  occurred_at_to: dateTime.optional(),
  object_kind: arrayParam(ObjectKindSchema).optional(),
  object_id: z.string().optional(),
  action: arrayParam(AuditActionSchema).optional(),
  source: arrayParam(RequestSourceSchema).optional(),
  request_id: z.string().optional(),
  job_id: z.string().optional(),
};

const AuditRecordListQuery = z.strictObject({
  ...filters,
  sort: sortParam(["occurred_at"]).optional(),
  ...pageParams,
});

const AuditExportQuery = z.strictObject({ ...filters, format: AuditExportFormatSchema });

/** Bytes of a download response (ADR-0040 §5.4). */
const Binary = z.string().meta({ format: "binary" });

function notImplemented(block: string): never {
  throw new Error(`Not implemented: M5 ${block}`);
}

export function auditRoutes(): ModuleRoute[] {
  return [
    defineRoute({
      method: "GET",
      url: `${GAME}/audit-records`,
      schema: {
        operationId: "listAuditRecords",
        tags: [TAG],
        summary: "操作记录（按范围、时间、对象、动作、来源、请求与 Job 筛选；前后差异读时算出）",
        params: gameParams,
        querystring: AuditRecordListQuery,
        response: { 200: pageOf(AuditRecord).meta({ id: "AuditRecordPage" }), ...problemResponses(404) },
      },
      handler: async () => notImplemented("2D"),
    }),
    defineRoute({
      method: "GET",
      url: `${GAME}/audit-records/export`,
      schema: {
        operationId: "exportAuditRecords",
        tags: [TAG],
        summary: "导出操作记录（CSV 或 JSON 数组；超上限 422，在写出任何字节之前）",
        params: gameParams,
        querystring: AuditExportQuery,
        response: {
          200: {
            description: "文件字节（Content-Disposition 用 RFC 5987 filename*）",
            content: { "text/csv": { schema: Binary }, "application/json": { schema: z.array(AuditRecord) } },
          },
          ...problemResponses(404, 422),
        },
      },
      handler: async () => notImplemented("2D"),
    }),
    defineRoute({
      method: "GET",
      url: `${GAME}/audit-settings`,
      schema: {
        operationId: "getAuditSettings",
        tags: [TAG],
        summary: "操作记录保留期（null 为永久）",
        params: gameParams,
        response: { 200: AuditSettings, ...problemResponses(404) },
      },
      handler: async () => notImplemented("2D"),
    }),
    defineRoute({
      method: "PUT",
      url: `${GAME}/audit-settings`,
      schema: {
        operationId: "replaceAuditSettings",
        tags: [TAG],
        summary: "修改操作记录保留期（末写覆盖）",
        params: gameParams,
        headers: clientHeaders,
        body: AuditSettings,
        response: { 200: AuditSettings, ...problemResponses(404, 422) },
      },
      handler: async () => notImplemented("2D"),
    }),
  ];
}
