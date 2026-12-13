// V1–V4 through Fastify with the platform plugins; the use cases are fakes (ADR-0037 http layer): validation, the
// unknown game, the evidence page, the bytes with their headers (410 once the object is gone), ETag on read and the
// If-Match handed through on write with 428 / 412 / 422 mapped.
import { Readable, Writable } from "node:stream";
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
import type { EvidenceRecord } from "../../application/ports.ts";
import { AUDIO_ERRORS } from "../../contract/errors.ts";
import { type AudioUseCases, audioRoutes } from "../../interface/routes.ts";

const HOST = { host: "127.0.0.1:5401" };
const WRITE = { ...HOST, "x-client": "CLI" };
// `EVIDENCE_EXPIRED` is the images module's code, shared by audio evidence (one code, one status); a stand-in here keeps
// this test off the images package.
const EVIDENCE_EXPIRED = {
  code: "EVIDENCE_EXPIRED",
  status: 410,
  title: "证据已过期清理",
  retryable: false,
} as const;
const errors = createErrorRegistry([...PLATFORM_ERRORS, ...AUDIO_ERRORS, EVIDENCE_EXPIRED]);
const ID = "0193a000-0000-7000-8000-00000000e001";
const GONE = "0193a000-0000-7000-8000-00000000e002";
const ETAG = '"rev-1"';
const BYTES = Buffer.from("mp3-bytes");

const record: EvidenceRecord = {
  id: ID,
  game_id: "example",
  job_id: "0193a000-0000-7000-8000-00000000a001",
  seq: 0,
  root_job_id: "0193a000-0000-7000-8000-00000000a000",
  media_type: "audio/mpeg",
  size_bytes: BYTES.length,
  sha256: "b".repeat(64),
  object_key: `evidence/example/${ID}`,
  created_at: new Date("2026-11-29T00:00:00Z"),
  expires_at: new Date("2026-12-06T00:00:00Z"),
};
const pair = (provider: "FAKE" | null) => ({ provider, default_model: provider === null ? null : "fake-audio" });
const settings = (revision: number, provider: "FAKE" | null) => ({
  view: {
    sfx: pair(provider),
    music: pair(provider),
    revision,
    providers: [{ id: "FAKE" as const, title: "假", configured: true, models: [{ id: "fake-audio", title: "合成" }] }],
  },
  etag: `"rev-${revision}"`,
});

const queries: unknown[] = [];
const useCases: AudioUseCases = {
  requireGame: (gameId) => {
    if (gameId !== "example") throw new AppError("GAME_NOT_FOUND", { detail: gameId });
  },
  listEvidence: async (_tx, _game, query) => {
    queries.push(query);
    return { items: [], total: 0, page: query.page, page_size: query.page_size };
  },
  evidenceToDownload: async (_tx, _game, id) => {
    if (id === ID || id === GONE) return { ...record, id, object_key: `evidence/example/${id}` };
    if (id === "expired") throw new AppError("EVIDENCE_EXPIRED");
    throw new AppError("NOT_FOUND");
  },
  readSettings: async () => settings(0, null),
  updateSettings: async (_tx, _game, ifMatch, body) => {
    checkIfMatch(ifMatch, ETAG);
    if (body.sfx.default_model !== "fake-audio") throw new AppError("AUDIO_MODEL_UNKNOWN");
    return settings(2, "FAKE");
  },
};

let app: HttpServer;
beforeAll(async () => {
  const logger = createLogger({ level: "fatal", destination: new Writable({ write: (_c, _e, done) => done() }) });
  app = await createHttpServer({ logger, errors, openapi: { title: "t", version: "0" } });
  const routes = audioRoutes({
    database: { transaction: (work) => work({} as Tx) },
    storage: {
      openStream: async (key) =>
        key.endsWith(GONE)
          ? null
          : { body: Readable.from([BYTES]), size_bytes: BYTES.length, media_type: "audio/mpeg" },
    },
    useCases,
  });
  for (const route of routes) app.route(route);
  await app.ready();
});
afterAll(() => app.close());

const get = (url: string) => app.inject({ method: "GET", url: `/api/games/example${url}`, headers: HOST });

test.each(["/audio-evidence", "/audio-evidence/x/content", "/audio-settings"])(
  "GET %s refuses an unknown game",
  async (path) => {
    const response = await app.inject({ method: "GET", url: `/api/games/nope${path}`, headers: HOST });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ code: "GAME_NOT_FOUND" });
  },
);

test("V1 hands the filters and the page to the use case", async () => {
  const response = await get(`/audio-evidence?id=${ID}&id=x&job_id=j1&root_job_id=r1&page=2&page_size=10`);
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ items: [], total: 0, page: 2, page_size: 10 });
  expect(queries.at(-1)).toMatchObject({ id: [ID, "x"], job_id: ["j1"], root_job_id: "r1", page: 2, page_size: 10 });
});

test("V2 streams the bytes with their type, length and digest", async () => {
  const response = await get(`/audio-evidence/${ID}/content`);
  expect(response.statusCode).toBe(200);
  expect(response.headers["content-type"]).toBe("audio/mpeg");
  expect(response.headers["content-length"]).toBe(String(BYTES.length));
  expect(response.headers.etag).toBe(`"${"b".repeat(64)}"`);
  expect(response.rawPayload.equals(BYTES)).toBe(true);
});

test("V2: 410 when expired or when the object is gone, 404 for an unknown id", async () => {
  for (const id of ["expired", GONE]) {
    const response = await get(`/audio-evidence/${id}/content`);
    expect(response.statusCode, id).toBe(410);
    expect(response.json()).toMatchObject({ code: "EVIDENCE_EXPIRED" });
  }
  expect((await get("/audio-evidence/unknown/content")).statusCode).toBe(404);
});

test("V3 answers the setting with its ETag", async () => {
  const response = await get("/audio-settings");
  expect(response.statusCode).toBe(200);
  expect(response.headers.etag).toBe('"rev-0"');
  expect(response.json()).toMatchObject({
    sfx: { provider: null, default_model: null },
    music: { provider: null, default_model: null },
    revision: 0,
  });
});

test("V4: If-Match handed through; 428 without it, 412 when stale, 422 for an unknown model, 400 for a bad body", async () => {
  const put = (headers: Record<string, string>, body: unknown) =>
    app.inject({
      method: "PUT",
      url: "/api/games/example/audio-settings",
      headers: { ...WRITE, ...headers },
      payload: body as Record<string, unknown>,
    });
  const pairOf = (provider: string, model: string) => ({ provider, default_model: model });
  const body = { sfx: pairOf("FAKE", "fake-audio"), music: pairOf("FAKE", "fake-audio") };
  const saved = await put({ "if-match": ETAG }, body);
  expect(saved.statusCode).toBe(200);
  expect(saved.headers.etag).toBe('"rev-2"');
  expect(saved.json()).toMatchObject({ sfx: { provider: "FAKE" }, music: { provider: "FAKE" }, revision: 2 });
  expect((await put({}, body)).statusCode).toBe(428);
  expect((await put({ "if-match": '"rev-0"' }, body)).statusCode).toBe(412);
  const unknown = await put({ "if-match": ETAG }, { ...body, sfx: pairOf("FAKE", "x") });
  expect(unknown.statusCode).toBe(422);
  expect(unknown.json()).toMatchObject({ code: "AUDIO_MODEL_UNKNOWN" });
  // Both kinds are required, and the provider must be one of the enum.
  expect((await put({ "if-match": ETAG }, { sfx: body.sfx })).statusCode).toBe(400);
  expect((await put({ "if-match": ETAG }, { ...body, music: pairOf("SUNO", "m") })).statusCode).toBe(400);
});
