// X1–X2 through Fastify with the platform plugins; the use cases are fakes (ADR-0037 http layer): the unknown game,
// ETag on read, If-Match handed through on write with 428 / 412 / 422 mapped, body validation.
import { Writable } from "node:stream";
import {
  AppError,
  checkIfMatch,
  createErrorRegistry,
  createHttpServer,
  createLogger,
  type HttpServer,
  PLATFORM_ERRORS,
  type Tx,
} from "@erp4/platform";
import { afterAll, beforeAll, expect, test } from "vitest";
import { TEXTS_ERRORS } from "../../contract/errors.ts";
import { type TextsUseCases, textsRoutes } from "../../interface/routes.ts";

const HOST = { host: "127.0.0.1:5401" };
const WRITE = { ...HOST, "x-client": "CLI" };
const errors = createErrorRegistry([...PLATFORM_ERRORS, ...TEXTS_ERRORS]);
const ETAG = '"rev-1"';

const settings = (revision: number, provider: "FAKE" | null) => ({
  view: {
    provider,
    default_model: provider === null ? null : "fake-schema",
    revision,
    providers: [
      { id: "FAKE" as const, title: "假", configured: true, models: [{ id: "fake-schema", title: "按 schema" }] },
    ],
  },
  etag: `"rev-${revision}"`,
});

const useCases: TextsUseCases = {
  requireGame: (gameId) => {
    if (gameId !== "example") throw new AppError("GAME_NOT_FOUND", { detail: gameId });
  },
  readSettings: async () => settings(0, null),
  updateSettings: async (_tx, _game, ifMatch, body) => {
    checkIfMatch(ifMatch, ETAG);
    if (body.default_model !== "fake-schema") throw new AppError("TEXT_MODEL_UNKNOWN");
    return settings(2, "FAKE");
  },
};

let app: HttpServer;
beforeAll(async () => {
  const logger = createLogger({ level: "fatal", destination: new Writable({ write: (_c, _e, done) => done() }) });
  app = await createHttpServer({ logger, errors, openapi: { title: "t", version: "0" } });
  for (const route of textsRoutes({ database: { transaction: (work) => work({} as Tx) }, useCases })) app.route(route);
  await app.ready();
});
afterAll(() => app.close());

test("GET /text-settings refuses an unknown game", async () => {
  const response = await app.inject({ method: "GET", url: "/api/games/nope/text-settings", headers: HOST });
  expect(response.statusCode).toBe(404);
  expect(response.json()).toMatchObject({ code: "GAME_NOT_FOUND" });
});

test("X1 answers the setting with its ETag", async () => {
  const response = await app.inject({ method: "GET", url: "/api/games/example/text-settings", headers: HOST });
  expect(response.statusCode).toBe(200);
  expect(response.headers.etag).toBe('"rev-0"');
  expect(response.json()).toMatchObject({ provider: null, default_model: null, revision: 0 });
});

test("X2: If-Match handed through; 428 without it, 412 when stale, 422 for an unknown model, 400 for a bad body", async () => {
  const put = (headers: Record<string, string>, body: Record<string, string>) =>
    app.inject({
      method: "PUT",
      url: "/api/games/example/text-settings",
      headers: { ...WRITE, ...headers },
      payload: body,
    });
  const body = { provider: "FAKE", default_model: "fake-schema" };
  const saved = await put({ "if-match": ETAG }, body);
  expect(saved.statusCode).toBe(200);
  expect(saved.headers.etag).toBe('"rev-2"');
  expect(saved.json()).toMatchObject({ provider: "FAKE", revision: 2 });
  expect((await put({}, body)).statusCode).toBe(428);
  expect((await put({ "if-match": '"rev-0"' }, body)).statusCode).toBe(412);
  const unknown = await put({ "if-match": ETAG }, { provider: "FAKE", default_model: "x" });
  expect(unknown.statusCode).toBe(422);
  expect(unknown.json()).toMatchObject({ code: "TEXT_MODEL_UNKNOWN" });
  expect((await put({ "if-match": ETAG }, { provider: "CLAUDE", default_model: "m" })).statusCode).toBe(400);
  expect((await put({ "if-match": ETAG }, { ...body, extra: "x" })).statusCode).toBe(400);
});
