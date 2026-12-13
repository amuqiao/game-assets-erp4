// V1–V4 (ADR-0040 §2.4b): audio evidence list and bytes, the game's audio provider setting (ETag / If-Match).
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
import { AudioEvidence, AudioSettings } from "../contract/schemas.ts";
import { AudioSettingsUpdate, Binary, EvidenceListQuery, rangeHeaders, settingsHeaders } from "./schemas.ts";

const TAG = "audio";
const GAME = "/api/games/:game_id";
const gameParams = z.strictObject({ game_id: z.string() });
const evidenceParams = z.strictObject({ game_id: z.string(), evidence_id: z.string() });

/** Content never changes for an evidence id: cache it privately for the time it is kept. */
const IMMUTABLE = "private, max-age=604800, immutable";

/** The use cases the routes call (bound by module.ts; http tests pass fakes). */
export interface AudioUseCases {
  /** Throws GAME_NOT_FOUND before any transaction is opened. */
  requireGame(gameId: string): void;
  listEvidence(tx: Tx, gameId: string, query: EvidenceQuery): Promise<Page<z.output<typeof AudioEvidence>>>;
  evidenceToDownload(tx: Tx, gameId: string, evidenceId: string): Promise<EvidenceRecord>;
  readSettings(tx: Tx, gameId: string): Promise<SettingsView>;
  updateSettings(
    tx: Tx,
    gameId: string,
    ifMatch: string | undefined,
    body: z.output<typeof AudioSettingsUpdate>,
  ): Promise<SettingsView>;
}

export interface AudioRouteDeps {
  readonly database: Pick<Database, "transaction">;
  readonly storage: Pick<ObjectStorage, "openStream">;
  readonly useCases: AudioUseCases;
}

export function audioRoutes(deps: AudioRouteDeps): ModuleRoute[] {
  const { database, useCases } = deps;
  const run = <T>(gameId: string, work: (tx: Tx) => Promise<T>): Promise<T> => {
    useCases.requireGame(gameId);
    return database.transaction(work);
  };

  return [
    defineRoute({
      method: "GET",
      url: `${GAME}/audio-evidence`,
      schema: {
        operationId: "listAudioEvidence",
        tags: [TAG],
        summary: "音频证据（Job 详情候选、证据选择器）；按 id、Job、根 Job 筛，固定按创建时间倒序；过期的已清理",
        params: gameParams,
        querystring: EvidenceListQuery,
        response: { 200: pageOf(AudioEvidence).meta({ id: "AudioEvidencePage" }), ...problemResponses(404) },
      },
      handler: async (request) => {
        const { game_id } = request.params;
        return run(game_id, (tx) => useCases.listEvidence(tx, game_id, request.query));
      },
    }),
    defineRoute({
      method: "GET",
      url: `${GAME}/audio-evidence/:evidence_id/content`,
      schema: {
        operationId: "getAudioEvidenceContent",
        tags: [TAG],
        summary: "音频证据原始返回的字节",
        params: evidenceParams,
        headers: rangeHeaders,
        response: {
          200: { description: "原始返回", content: { "*/*": { schema: Binary } } },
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
      url: `${GAME}/audio-settings`,
      schema: {
        operationId: "getAudioSettings",
        tags: [TAG],
        summary:
          "本游戏的音频供应商设置（音效、音乐与语音各一对）与可选项和各模型的能力（带 ETag）；未设置的一对为 null",
        params: gameParams,
        response: { 200: AudioSettings, ...problemResponses(404) },
      },
      handler: async (request, reply) => {
        const { game_id } = request.params;
        const { view, etag } = await run(game_id, (tx) => useCases.readSettings(tx, game_id));
        return reply.header("etag", etag).send(view);
      },
    }),
    defineRoute({
      method: "PUT",
      url: `${GAME}/audio-settings`,
      schema: {
        operationId: "putAudioSettings",
        tags: [TAG],
        summary:
          "设置音效、音乐与语音的供应商与默认模型（默认模型须服务该对的类型；一对可为空）（需 If-Match；修订号 +1，写操作记录）",
        params: gameParams,
        headers: settingsHeaders,
        body: AudioSettingsUpdate,
        response: { 200: AudioSettings, ...problemResponses(404, 412, 422, 428) },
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
