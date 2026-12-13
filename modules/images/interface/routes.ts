// M1–M4 (ADR-0040 §2.4): evidence list and bytes, the game's image provider setting (ETag / If-Match).
import {
  AppError,
  type Database,
  defineRoute,
  type ModuleRoute,
  type ObjectStorage,
  type Page,
  pageOf,
  problemResponses,
  sendRanged,
  type Tx,
} from "@erp4/platform";
import { z } from "zod";
import type { EvidenceQuery } from "../application/evidence.ts";
import type { EvidenceRecord } from "../application/ports.ts";
import type { SettingsView } from "../application/settings.ts";
import { Evidence, ImageSettings } from "../contract/schemas.ts";
import { Binary, EvidenceListQuery, ImageSettingsUpdate, rangeHeaders, settingsHeaders } from "./schemas.ts";

const TAG = "images";
const GAME = "/api/games/:game_id";
const gameParams = z.strictObject({ game_id: z.string() });
const evidenceParams = z.strictObject({ game_id: z.string(), evidence_id: z.string() });

/** Content never changes for an evidence id: cache it privately for the time it is kept. */
const IMMUTABLE = "private, max-age=604800, immutable";

/** The use cases the routes call (bound by module.ts; http tests pass fakes). */
export interface ImagesUseCases {
  /** Throws GAME_NOT_FOUND before any transaction is opened. */
  requireGame(gameId: string): void;
  listEvidence(tx: Tx, gameId: string, query: EvidenceQuery): Promise<Page<z.output<typeof Evidence>>>;
  evidenceToDownload(tx: Tx, gameId: string, evidenceId: string): Promise<EvidenceRecord>;
  readSettings(tx: Tx, gameId: string): Promise<SettingsView>;
  updateSettings(
    tx: Tx,
    gameId: string,
    ifMatch: string | undefined,
    body: z.output<typeof ImageSettingsUpdate>,
  ): Promise<SettingsView>;
}

export interface ImagesRouteDeps {
  readonly database: Pick<Database, "transaction">;
  readonly storage: Pick<ObjectStorage, "openStream">;
  readonly useCases: ImagesUseCases;
}

export function imagesRoutes(deps: ImagesRouteDeps): ModuleRoute[] {
  const { database, useCases } = deps;
  const run = <T>(gameId: string, work: (tx: Tx) => Promise<T>): Promise<T> => {
    useCases.requireGame(gameId);
    return database.transaction(work);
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
      handler: async (request) => {
        const { game_id } = request.params;
        return run(game_id, (tx) => useCases.listEvidence(tx, game_id, request.query));
      },
    }),
    defineRoute({
      method: "GET",
      url: `${GAME}/image-evidence/:evidence_id/content`,
      schema: {
        operationId: "getImageEvidenceContent",
        tags: [TAG],
        summary: "证据原图字节",
        params: evidenceParams,
        headers: rangeHeaders,
        response: {
          200: { description: "原图", content: { "*/*": { schema: Binary } } },
          206: {
            description: "单个字节区间（Range；Content-Range 给出区间与总长）",
            content: { "*/*": { schema: Binary } },
          },
          ...problemResponses(404, 410, 416),
        },
      },
      handler: async (request, reply) => {
        const { game_id, evidence_id } = request.params;
        const row = await run(game_id, (tx) => useCases.evidenceToDownload(tx, game_id, evidence_id));
        const etag = `"${row.sha256}"`;
        reply.type(row.media_type).header("etag", etag).header("cache-control", IMMUTABLE);
        return sendRanged(request, reply, {
          etag,
          size_bytes: row.size_bytes,
          open: (range) => deps.storage.openStream(row.object_key, range),
          missing: () => new AppError("EVIDENCE_EXPIRED", { detail: `证据 ${evidence_id} 的对象已清理` }),
        });
      },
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
      handler: async (request, reply) => {
        const { game_id } = request.params;
        const { view, etag } = await run(game_id, (tx) => useCases.readSettings(tx, game_id));
        return reply.header("etag", etag).send(view);
      },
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
      handler: async (request, reply) => {
        const { game_id } = request.params;
        const { view, etag } = await run(game_id, (tx) =>
          useCases.updateSettings(tx, game_id, request.headers["if-match"], request.body),
        );
        return reply.header("etag", etag).send(view);
      },
    }),
  ];
}
