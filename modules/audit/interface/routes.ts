// U1–U4 (ADR-0040 §2.9, ADR-0021 §3–§4): the audit records with their read-time changes, their export (a download
// GET streamed from a REPEATABLE READ snapshot, refused over the bound before any byte is written) and the per-game
// retention settings.
//
// The export is the one route that writes its response inside its transaction (ADR-0016 §2): once the bound is checked
// the reply is hijacked and the batches go straight to the socket with backpressure; the response is ended only after
// the snapshot transaction closed cleanly. Any failure after the headers — a query, a timeout, the client gone —
// destroys the socket instead (a truncated file never looks complete) and rethrows, so the transaction rolls back and
// Fastify logs the error. One export runs at a time in the process; a second one waits for it.

import type { ServerResponse } from "node:http";
import {
  AppError,
  type AuditRecordFilter,
  arrayParam,
  clientHeaders,
  type Database,
  defineRoute,
  type FrozenRegistry,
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
import { type ExportDeps, type ExportSink, exportRecords } from "../application/export.ts";
import { MEDIA_TYPES } from "../application/export-format.ts";
import { listRecords } from "../application/records.ts";
import { readSettings, replaceSettings, type SettingsDeps } from "../application/settings.ts";
import {
  AuditActionSchema,
  type AuditExportFormat,
  AuditExportFormatSchema,
  AuditRecord,
  AuditSettings,
} from "../contract/schemas.ts";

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

type FilterQuery = z.output<z.ZodObject<typeof filters>>;

function filterOf(gameId: string, q: FilterQuery): AuditRecordFilter {
  return {
    game_id: q.scope === "PLATFORM" ? null : gameId,
    ...(q.occurred_at_from === undefined ? {} : { occurred_at_from: new Date(q.occurred_at_from) }),
    ...(q.occurred_at_to === undefined ? {} : { occurred_at_to: new Date(q.occurred_at_to) }),
    ...(q.object_kind === undefined ? {} : { object_kinds: q.object_kind }),
    ...(q.object_id === undefined ? {} : { object_id: q.object_id }),
    ...(q.action === undefined ? {} : { actions: q.action }),
    ...(q.source === undefined ? {} : { sources: q.source }),
    ...(q.request_id === undefined ? {} : { request_id: q.request_id }),
    ...(q.job_id === undefined ? {} : { job_id: q.job_id }),
  };
}

/** The parts of Fastify's reply the export uses. */
interface HijackableReply {
  readonly raw: ServerResponse;
  hijack(): unknown;
  getHeaders(): Record<string, string | number | readonly string[] | undefined>;
}

/** The hijacked response as the export's sink: headers on open, then writes that wait for `drain`. */
function responseSink(reply: HijackableReply, format: AuditExportFormat, fileName: string): ExportSink {
  const raw = reply.raw;
  const gone = () => raw.destroyed || raw.writableEnded || raw.socket === null || raw.socket.destroyed;
  return {
    open() {
      reply.hijack();
      raw.writeHead(200, {
        ...reply.getHeaders(),
        "content-type": MEDIA_TYPES[format],
        "content-disposition": `attachment; filename="${fileName}"`,
      });
    },
    write(chunk) {
      if (gone()) return Promise.reject(new Error("The client went away during the audit export"));
      if (chunk === "" || raw.write(chunk)) return Promise.resolve();
      return new Promise((resolve, reject) => {
        const settle = (error?: Error) => {
          raw.off("drain", onDrain);
          raw.off("close", onClose);
          if (error === undefined) resolve();
          else reject(error);
        };
        const onDrain = () => settle();
        const onClose = () => settle(new Error("The client went away during the audit export"));
        raw.on("drain", onDrain);
        raw.on("close", onClose);
      });
    },
  };
}

export interface AuditRoutesDeps {
  readonly registry: Pick<FrozenRegistry, "game">;
  readonly database: Pick<Database, "transaction">;
  readonly settings: SettingsDeps;
  readonly export: ExportDeps;
}

export function auditRoutes(deps: AuditRoutesDeps): ModuleRoute[] {
  const { registry, database } = deps;
  const requireGame = (gameId: string) => {
    if (registry.game(gameId) === undefined) throw new AppError("GAME_NOT_FOUND", { detail: gameId });
  };
  // One export at a time in this process (ADR-0021 §3, M5 审查): each waits for the one before it.
  let exporting: Promise<unknown> = Promise.resolve();
  const oneAtATime = <T>(work: () => Promise<T>): Promise<T> => {
    const run = exporting.then(work);
    exporting = run.catch(() => undefined);
    return run;
  };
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
      handler: async (request) => {
        const gameId = request.params.game_id;
        requireGame(gameId);
        const q = request.query;
        return database.transaction((tx) =>
          listRecords(tx, {
            filter: filterOf(gameId, q),
            order: q.sort?.[0] ?? "-occurred_at",
            page: q.page,
            page_size: q.page_size,
          }),
        );
      },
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
      handler: async (request, reply) => {
        const gameId = request.params.game_id;
        requireGame(gameId);
        const q = request.query;
        const filter = filterOf(gameId, q);
        const scope = q.scope === "PLATFORM" ? "platform" : gameId;
        const fileName = `audit-records-${scope}.${q.format.toLowerCase()}`;
        await oneAtATime(async () => {
          try {
            await database.transaction((tx) =>
              exportRecords(tx, deps.export, filter, q.format, responseSink(reply, q.format, fileName)),
            );
          } catch (error) {
            // Refused before the headers (over the bound, a failed count): an ordinary problem response.
            if (!reply.raw.headersSent) throw error;
            reply.raw.destroy();
            throw error;
          }
          reply.raw.end();
        });
      },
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
      handler: async (request) => {
        const gameId = request.params.game_id;
        requireGame(gameId);
        return database.transaction((tx) => readSettings(tx, deps.settings, gameId));
      },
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
      handler: async (request) => {
        const gameId = request.params.game_id;
        requireGame(gameId);
        return database.transaction((tx) => replaceSettings(tx, deps.settings, gameId, request.body));
      },
    }),
  ];
}
