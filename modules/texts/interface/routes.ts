// X1–X2 (ADR-0019 §12, ADR-0040 §2.4a): the game's text provider setting (ETag / If-Match).
import { type Database, defineRoute, type ModuleRoute, problemResponses, type Tx } from "@erp4/platform";
import { z } from "zod";
import type { SettingsView } from "../application/settings.ts";
import { TextSettings } from "../contract/schemas.ts";
import { settingsHeaders, TextSettingsUpdate } from "./schemas.ts";

const TAG = "texts";
const GAME = "/api/games/:game_id";
const gameParams = z.strictObject({ game_id: z.string() });

/** The use cases the routes call (bound by module.ts; http tests pass fakes). */
export interface TextsUseCases {
  /** Throws GAME_NOT_FOUND before any transaction is opened. */
  requireGame(gameId: string): void;
  readSettings(tx: Tx, gameId: string): Promise<SettingsView>;
  updateSettings(
    tx: Tx,
    gameId: string,
    ifMatch: string | undefined,
    body: z.output<typeof TextSettingsUpdate>,
  ): Promise<SettingsView>;
}

export interface TextsRouteDeps {
  readonly database: Pick<Database, "transaction">;
  readonly useCases: TextsUseCases;
}

export function textsRoutes(deps: TextsRouteDeps): ModuleRoute[] {
  const { database, useCases } = deps;
  const run = <T>(gameId: string, work: (tx: Tx) => Promise<T>): Promise<T> => {
    useCases.requireGame(gameId);
    return database.transaction(work);
  };
  return [
    defineRoute({
      method: "GET",
      url: `${GAME}/text-settings`,
      schema: {
        operationId: "getTextSettings",
        tags: [TAG],
        summary: "本游戏的文本模型供应商设置与可选项（带 ETag）；未设置时 provider 为 null",
        params: gameParams,
        response: { 200: TextSettings, ...problemResponses(404) },
      },
      handler: async (request, reply) => {
        const { game_id } = request.params;
        const { view, etag } = await run(game_id, (tx) => useCases.readSettings(tx, game_id));
        return reply.header("etag", etag).send(view);
      },
    }),
    defineRoute({
      method: "PUT",
      url: `${GAME}/text-settings`,
      schema: {
        operationId: "putTextSettings",
        tags: [TAG],
        summary: "设置文本模型供应商与默认模型（需 If-Match；修订号 +1，写操作记录）",
        params: gameParams,
        headers: settingsHeaders,
        body: TextSettingsUpdate,
        response: { 200: TextSettings, ...problemResponses(404, 412, 422, 428) },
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
