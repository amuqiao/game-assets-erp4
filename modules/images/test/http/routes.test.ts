// M1–M4 through Fastify with the platform plugins; the use cases are fakes (ADR-0037 http layer): validation, the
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
import { IMAGES_ERRORS } from "../../contract/errors.ts";
import { type ImagesUseCases, imagesRoutes } from "../../interface/routes.ts";

const HOST = { host: "127.0.0.1:5401" };
const WRITE = { ...HOST, "x-client": "CLI" };
const errors = createErrorRegistry([...PLATFORM_ERRORS, ...IMAGES_ERRORS]);
const ID = "0193a000-0000-7000-8000-00000000e001";
const GONE = "0193a000-0000-7000-8000-00000000e002";
const ETAG = '"rev-1"';
const BYTES = Buffer.from("png-bytes");

const record: EvidenceRecord = {
  id: ID,
  game_id: "example",
  job_id: "0193a000-0000-7000-8000-00000000a001",
  seq: 0,
  root_job_id: "0193a000-0000-7000-8000-00000000a000",
  media_type: "image/png",
  size_bytes: BYTES.length,
  sha256: "b".repeat(64),
  object_key: `evidence/example/${ID}`,
  references: [],
  created_at: new Date("2026-11-29T00:00:00Z"),
  expires_at: new Date("2026-12-06T00:00:00Z"),
};
const settings = (revision: number, provider: "FAKE" | null) => ({
  view: {
    provider,
    default_model: provider === null ? null : "fake-flat",
    revision,
    providers: [{ id: "FAKE" as const, title: "假", configured: true, models: [{ id: "fake-flat", title: "纯色" }] }],
  },
  etag: `"rev-${revision}"`,
});

const queries: unknown[] = [];
const useCases: ImagesUseCases = {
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
    if (body.default_model !== "fake-flat") throw new AppError("IMAGE_MODEL_UNKNOWN");
    return settings(2, "FAKE");
  },
};

const opened: Array<{ start: number; end: number } | undefined> = [];
let app: HttpServer;
beforeAll(async () => {
  const logger = createLogger({ level: "fatal", destination: new Writable({ write: (_c, _e, done) => done() }) });
  app = await createHttpServer({ logger, errors, openapi: { title: "t", version: "0" } });
  const routes = imagesRoutes({
    database: { transaction: (work) => work({} as Tx) },
    storage: {
      openStream: async (key, range) => {
        opened.push(range);
        if (key.endsWith(GONE)) return null;
        const bytes = BYTES.subarray(range?.start, range === undefined ? undefined : range.end + 1);
        return { body: Readable.from([bytes]), size_bytes: bytes.length, media_type: "image/png" };
      },
    },
    useCases,
  });
  for (const route of routes) app.route(route);
  await app.ready();
});
afterAll(() => app.close());

const get = (url: string) => app.inject({ method: "GET", url: `/api/games/example${url}`, headers: HOST });

test.each(["/image-evidence", "/image-evidence/x/content", "/image-settings"])(
  "GET %s refuses an unknown game",
  async (path) => {
    const response = await app.inject({ method: "GET", url: `/api/games/nope${path}`, headers: HOST });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ code: "GAME_NOT_FOUND" });
  },
);

test("M1 hands the filters and the page to the use case", async () => {
  const response = await get(`/image-evidence?id=${ID}&id=x&job_id=j1&root_job_id=r1&page=2&page_size=10`);
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ items: [], total: 0, page: 2, page_size: 10 });
  expect(queries.at(-1)).toMatchObject({ id: [ID, "x"], job_id: ["j1"], root_job_id: "r1", page: 2, page_size: 10 });
});

test("M2 streams the bytes with their type, length and digest", async () => {
  const response = await get(`/image-evidence/${ID}/content`);
  expect(response.statusCode).toBe(200);
  expect(response.headers["content-type"]).toBe("image/png");
  expect(response.headers["content-length"]).toBe(String(BYTES.length));
  expect(response.headers.etag).toBe(`"${"b".repeat(64)}"`);
  expect(response.rawPayload.equals(BYTES)).toBe(true);
});

test("M2: Range answers 206 with the range, 416 beyond the object, the whole object when ignored; HEAD opens nothing", async () => {
  const url = `/image-evidence/${ID}/content`;
  const etag = `"${"b".repeat(64)}"`;
  const total = BYTES.length;
  expect((await get(url)).headers["accept-ranges"]).toBe("bytes");

  const partial = await app.inject({
    method: "GET",
    url: `/api/games/example${url}`,
    headers: { ...HOST, range: "bytes=1-2" },
  });
  expect(partial.statusCode).toBe(206);
  expect(partial.rawPayload.equals(BYTES.subarray(1, 3))).toBe(true);
  expect(partial.headers).toMatchObject({
    "content-range": `bytes 1-2/${total}`,
    "content-length": "2",
    "content-type": "image/png",
    etag,
    "cache-control": "private, max-age=604800, immutable",
  });
  expect(opened.at(-1)).toEqual({ start: 1, end: 2 });

  const withRange = (range: string, extra: Record<string, string> = {}) =>
    app.inject({ method: "GET", url: `/api/games/example${url}`, headers: { ...HOST, range, ...extra } });
  const suffix = await withRange("bytes=-1");
  expect([suffix.statusCode, suffix.headers["content-range"]]).toEqual([
    206,
    `bytes ${total - 1}-${total - 1}/${total}`,
  ]);
  const beyond = await withRange(`bytes=${total}-`);
  expect(beyond.statusCode).toBe(416);
  expect(beyond.headers["content-range"]).toBe(`bytes */${total}`);
  expect(beyond.json()).toMatchObject({ code: "RANGE_NOT_SATISFIABLE" });
  const multi = await withRange("bytes=0-0,2-2");
  expect([multi.statusCode, multi.rawPayload.equals(BYTES)]).toEqual([200, true]);
  expect((await withRange("bytes=0-0", { "if-range": etag })).statusCode).toBe(206);
  const stale = await withRange("bytes=0-0", { "if-range": `"${"c".repeat(64)}"` });
  expect([stale.statusCode, stale.rawPayload.equals(BYTES)]).toEqual([200, true]);

  const before = opened.length;
  const head = await app.inject({ method: "HEAD", url: `/api/games/example${url}`, headers: HOST });
  expect([head.statusCode, head.body, head.headers["content-length"]]).toEqual([200, "", String(total)]);
  expect(opened.length).toBe(before);
});

test("M2: 410 when expired or when the object is gone, 404 for an unknown id", async () => {
  for (const id of ["expired", GONE]) {
    const response = await get(`/image-evidence/${id}/content`);
    expect(response.statusCode, id).toBe(410);
    expect(response.json()).toMatchObject({ code: "EVIDENCE_EXPIRED" });
  }
  expect((await get("/image-evidence/unknown/content")).statusCode).toBe(404);
});

test("M3 answers the setting with its ETag", async () => {
  const response = await get("/image-settings");
  expect(response.statusCode).toBe(200);
  expect(response.headers.etag).toBe('"rev-0"');
  expect(response.json()).toMatchObject({ provider: null, default_model: null, revision: 0 });
});

test("M4: If-Match handed through; 428 without it, 412 when stale, 422 for an unknown model", async () => {
  const put = (headers: Record<string, string>, body: Record<string, string>) =>
    app.inject({
      method: "PUT",
      url: "/api/games/example/image-settings",
      headers: { ...WRITE, ...headers },
      payload: body,
    });
  const body = { provider: "FAKE", default_model: "fake-flat" };
  const saved = await put({ "if-match": ETAG }, body);
  expect(saved.statusCode).toBe(200);
  expect(saved.headers.etag).toBe('"rev-2"');
  expect(saved.json()).toMatchObject({ provider: "FAKE", revision: 2 });
  expect((await put({}, body)).statusCode).toBe(428);
  expect((await put({ "if-match": '"rev-0"' }, body)).statusCode).toBe(412);
  const unknown = await put({ "if-match": ETAG }, { provider: "FAKE", default_model: "x" });
  expect(unknown.statusCode).toBe(422);
  expect(unknown.json()).toMatchObject({ code: "IMAGE_MODEL_UNKNOWN" });
  expect((await put({ "if-match": ETAG }, { provider: "MIDJOURNEY", default_model: "m" })).statusCode).toBe(400);
});
