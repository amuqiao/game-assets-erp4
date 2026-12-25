// I2–I11, D1 and L2 through Fastify with the platform plugins; the use cases and object storage are fakes (ADR-0037
// http layer): request validation, status codes, headers (ETag, 304, Location, Content-Disposition) and the multipart
// form handed to the import use cases.
import { Readable, Writable } from "node:stream";
import type { JobView } from "@erp4/jobs";
import {
  AppError,
  createErrorRegistry,
  createHttpServer,
  createLogger,
  type HttpServer,
  PLATFORM_ERRORS,
  type Tx,
} from "@erp4/platform";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { ImportRequest } from "../../application/import-item.ts";
import type { ItemDetail } from "../../application/queries.ts";
import { ITEMS_ERRORS } from "../../contract/errors.ts";
import { type ItemsUseCases, itemsRoutes } from "../../interface/routes.ts";

const HOST = { host: "127.0.0.1:5401" };
const ID = "0193a000-0000-7000-8000-000000abc123";
const SHA = "a".repeat(64);
const errors = createErrorRegistry([...PLATFORM_ERRORS, ...ITEMS_ERRORS]);
const JOB = "0193a000-0000-7000-8000-000000000b01";

const exportJob: JobView = {
  id: JOB,
  game_id: "example",
  type: "items.export",
  state: "QUEUED",
  source: "WORKBENCH",
  source_ref: null,
  parent_job_id: null,
  root_job_id: JOB,
  call_key: null,
  child_count: 0,
  target: null,
  params: { item_ids: [ID] },
  basis: { fingerprint: "f" },
  inputs: [],
  outputs: { count: 0, first: null },
  result: null,
  failure: null,
  attempt: 1,
  progress: null,
  cost: null,
  priority: 5,
  idempotency_key: "k1",
  handled: false,
  created_at: new Date("2026-11-29T00:00:00Z"),
  started_at: null,
  finished_at: null,
  actions: {
    retry: { allowed: false, reason_code: "JOB_NOT_RETRYABLE", reason: "不可重试" },
    cancel: { allowed: true },
    set_handled: { allowed: false, reason_code: "JOB_NOT_HANDLEABLE", reason: "不可标记" },
    rerun: { allowed: true },
  },
};
const exported: { item_ids: readonly string[]; idempotencyKey: string | undefined }[] = [];

const detail: ItemDetail = {
  id: ID,
  product_id: "note",
  title: "便签",
  grade: "UNGRADED",
  recommended: false,
  thumbnail: null,
  deleted_at: null,
  purged: false,
  attributes: { title: "便签", lines: 2 },
  media_type: "text/plain",
  producer_job_id: null,
  created_at: "2026-11-29T00:00:00.000Z",
  actions: {
    delete: { allowed: true },
    play: { allowed: false, reason_code: "PRODUCT_HAS_NO_PLAYER", reason: "产品没有试玩器" },
  },
  content: { sha256: SHA, size_bytes: 5, media_type: "text/plain" },
  report: null,
  sources: [],
};

const imports: ImportRequest[] = [];
const useCases: ItemsUseCases = {
  review: async () => undefined,
  requireGame: (gameId) => {
    if (gameId !== "example") throw new AppError("GAME_NOT_FOUND", { detail: gameId });
  },
  search: async (_tx, _game, query) => {
    if (query.product_id === "nope") throw new AppError("PRODUCT_NOT_FOUND");
    return {
      items: [detail].map(({ content, report, sources, ...row }) => row),
      total: 1,
      page: query.page,
      page_size: query.page_size,
    };
  },
  count: async () => ({ groups: [{ key: "note", count: 1 }], total: 1 }),
  get: async (_tx, _game, itemId) => {
    if (itemId !== ID) throw new AppError("NOT_FOUND");
    return detail;
  },
  lineage: async () => ({ nodes: [{ id: ID, purged: true }], edges: [] }),
  file: async (_tx, _game, itemId, kind) => {
    if (kind === "report") throw new AppError("ITEM_HAS_NO_REPORT");
    return {
      id: itemId,
      title: "便签",
      file: { sha256: itemId === ID ? SHA : "b".repeat(64), size_bytes: 5, media_type: "text/plain" },
    };
  },
  ladder: async (_tx, _game, productId) => ({
    view: {
      product_id: productId,
      source: "NONE",
      revision: 0,
      grades: [],
      code_default: null,
      tombstones: [],
      updated_at: null,
      actions: { save: { allowed: true }, reset: { allowed: false, reason_code: "GRADE_LADDER_NOT_OVERRIDDEN" } },
    },
    etag: '"ladder-etag"',
  }),
  prepareImport: async (_tx, request) => {
    imports.push(request);
    return {
      attributes: request.metadata.attributes,
      measured: [],
      content: { sha256: SHA, size_bytes: request.content.bytes.byteLength, media_type: request.content.media_type },
      report: null,
      audio_evidence: [],
      evidence: [],
    };
  },
  commitImport: async (_tx, request) => ({ id: ID, created: request.metadata.import_key !== "again" }),
  deleteItem: async () => undefined,
  deleteItems: async (_tx, _game, ids) =>
    ids.map((id) =>
      id === ID
        ? { ok: true as const, value: undefined }
        : {
            ok: false as const,
            error: new AppError("ITEM_HAS_HOLDERS", {
              extensions: { holders: [{ kind: "ALBUM", id: "a1", name: "第一册" }] },
            }),
          },
    ),
  ladders: async (_tx, _game, query) => ({ items: [], total: 0, page: query.page, page_size: query.page_size }),
  saveLadder: async () => {
    throw new AppError("PRECONDITION_REQUIRED");
  },
  resetLadder: async () => {
    throw new AppError("GRADE_LADDER_NOT_OVERRIDDEN");
  },
  previewLadder: async () => ({ grades: [], ungraded: { before_count: 0, after_count: 0 }, changed_samples: [] }),
  exportItems: async (_tx, _game, request) => {
    exported.push(request);
    if (request.item_ids.includes("missing"))
      throw new AppError("VALIDATION_FAILED", {
        errors: [{ pointer: "/item_ids/0", code: "REF_NOT_FOUND", message: "件 missing 不存在" }],
      });
    return { job: exportJob, replayed: request.idempotencyKey === "seen" };
  },
  clearItems: async (_tx, _game, request) => {
    if (request.product_id === "held")
      throw new AppError("ITEM_HAS_HOLDERS", {
        extensions: { holders: [{ kind: "ALBUM", id: "a1", name: "第一册" }] },
      });
    return { deleted: 3 };
  },
};

const written: string[] = [];
const opened: Array<{ key: string; range: { start: number; end: number } | undefined }> = [];
let app: HttpServer;
beforeAll(async () => {
  const logger = createLogger({ level: "fatal", destination: new Writable({ write: (_c, _e, done) => done() }) });
  app = await createHttpServer({ logger, errors, openapi: { title: "t", version: "0" } });
  const routes = itemsRoutes({
    database: { transaction: (work) => work({} as Tx) },
    errors,
    storage: {
      openStream: async (key, range) => {
        opened.push({ key, range });
        if (!key.endsWith(SHA)) return null;
        const bytes = Buffer.from("hello").subarray(range?.start, range === undefined ? undefined : range.end + 1);
        return { body: Readable.from([bytes]), size_bytes: bytes.length, media_type: "text/plain" };
      },
      putBlob: async (body, mediaType) => {
        written.push(`${mediaType}:${Buffer.from(body).toString()}`);
        return { sha256: SHA, size_bytes: body.byteLength, media_type: mediaType };
      },
    },
    useCases,
    importLimits: { ceiling: 32, content: (_game, product) => (product === "big" ? 32 : 16), report: 16 },
  });
  for (const route of routes) app.route(route);
  await app.ready();
});
afterAll(() => app.close());

const post = (url: string, payload: unknown) =>
  app.inject({ method: "POST", url, headers: { ...HOST, "x-client": "WORKBENCH" }, payload: payload as object });
const get = (url: string, headers: Record<string, string> = {}) =>
  app.inject({ method: "GET", url, headers: { ...HOST, ...headers } });

test("I2 answers a page; the body is validated; use-case problems pass through", async () => {
  const ok = await post("/api/games/example/items:search", { product_id: "note", sort: ["-created_at"] });
  expect(ok.statusCode).toBe(200);
  expect(ok.json()).toMatchObject({ items: [{ id: ID, title: "便签" }], total: 1, page: 1, page_size: 50 });
  const invalid = await post("/api/games/example/items:search", { page_size: 500, color: "red" });
  expect(invalid.statusCode).toBe(400);
  expect(invalid.json()).toMatchObject({ code: "INVALID_REQUEST" });
  expect((await post("/api/games/example/items:search", { product_id: "nope" })).json()).toMatchObject({
    code: "PRODUCT_NOT_FOUND",
    status: 422,
  });
  expect((await post("/api/games/other/items:search", {})).json()).toMatchObject({ code: "GAME_NOT_FOUND" });
});

test("I3 answers groups; group_by is required", async () => {
  expect((await post("/api/games/example/items:count", { group_by: "PRODUCT" })).json()).toEqual({
    groups: [{ key: "note", count: 1 }],
    total: 1,
  });
  expect((await post("/api/games/example/items:count", {})).json()).toMatchObject({
    code: "INVALID_REQUEST",
    errors: [{ pointer: "/group_by", code: "REQUIRED" }],
  });
});

test("I4 and I5 answer the item and its lineage; unknown items are 404", async () => {
  expect((await get(`/api/games/example/items/${ID}`)).json()).toEqual(detail);
  expect((await get("/api/games/example/items/other")).statusCode).toBe(404);
  expect((await get(`/api/games/example/items/${ID}/lineage`)).json()).toEqual({
    nodes: [{ id: ID, purged: true }],
    edges: [],
  });
});

test("I6 streams with ETag and caching headers, answers 304 on a match, 404 when the object is gone", async () => {
  const response = await get(`/api/games/example/items/${ID}/content`);
  expect(response.statusCode).toBe(200);
  expect(response.body).toBe("hello");
  expect(response.headers).toMatchObject({
    etag: `"${SHA}"`,
    "cache-control": "private, max-age=31536000, immutable",
    "content-type": "text/plain",
    "content-length": "5",
  });
  expect(response.headers["content-disposition"]).toContain(encodeURIComponent("件-便签-abc123.txt"));
  const cached = await get(`/api/games/example/items/${ID}/content`, { "if-none-match": `"x", "${SHA}"` });
  expect(cached.statusCode).toBe(304);
  expect((await get(`/api/games/example/items/${ID}/content`, { "if-none-match": "*" })).statusCode).toBe(304);
  const gone = await get("/api/games/example/items/missing/content");
  expect(gone.statusCode).toBe(404);
  expect(gone.json()).toMatchObject({ code: "ITEM_CONTENT_MISSING" });
  expect((await get(`/api/games/example/items/${ID}/report`)).json()).toMatchObject({ code: "ITEM_HAS_NO_REPORT" });
});

test("I6: Range answers 206, 416, or the whole object (ADR-0042 §12)", async () => {
  const url = `/api/games/example/items/${ID}/content`;
  const whole = await get(url);
  expect(whole.statusCode).toBe(200);
  expect(whole.headers["accept-ranges"]).toBe("bytes");

  const partial = await get(url, { range: "bytes=1-3" });
  expect(partial.statusCode).toBe(206);
  expect(partial.body).toBe("ell");
  expect(partial.headers).toMatchObject({
    "content-range": "bytes 1-3/5",
    "content-length": "3",
    "accept-ranges": "bytes",
    etag: `"${SHA}"`,
    "cache-control": "private, max-age=31536000, immutable",
    "content-type": "text/plain",
  });
  expect(partial.headers["content-disposition"]).toContain(encodeURIComponent("件-便签-abc123.txt"));
  expect(opened.at(-1)?.range).toEqual({ start: 1, end: 3 });

  const open = await get(url, { range: "bytes=3-" });
  expect([open.statusCode, open.body, open.headers["content-range"]]).toEqual([206, "lo", "bytes 3-4/5"]);
  const suffix = await get(url, { range: "bytes=-2" });
  expect([suffix.statusCode, suffix.body, suffix.headers["content-range"]]).toEqual([206, "lo", "bytes 3-4/5"]);
  const clamped = await get(url, { range: "bytes=2-99" });
  expect([clamped.statusCode, clamped.body, clamped.headers["content-range"]]).toEqual([206, "llo", "bytes 2-4/5"]);

  const beyond = await get(url, { range: "bytes=5-" });
  expect(beyond.statusCode).toBe(416);
  expect(beyond.headers["content-range"]).toBe("bytes */5");
  expect(beyond.headers["content-type"]).toContain("application/problem+json");
  expect(beyond.json()).toMatchObject({ code: "RANGE_NOT_SATISFIABLE", status: 416 });
  expect((await get(url, { range: "bytes=-0" })).statusCode).toBe(416);

  for (const range of ["bytes=0-1,3-4", "items=0-1", "bytes=3-1", "bytes=a-b", "bytes=-"]) {
    const ignored = await get(url, { range });
    expect([range, ignored.statusCode, ignored.body, ignored.headers["content-range"]]).toEqual([
      range,
      200,
      "hello",
      undefined,
    ]);
  }

  const matching = await get(url, { range: "bytes=0-1", "if-range": `"${SHA}"` });
  expect([matching.statusCode, matching.body]).toEqual([206, "he"]);
  const stale = await get(url, { range: "bytes=0-1", "if-range": `"${"c".repeat(64)}"` });
  expect([stale.statusCode, stale.body]).toEqual([200, "hello"]);
  const dated = await get(url, { range: "bytes=0-1", "if-range": "Wed, 21 Oct 2015 07:28:00 GMT" });
  expect(dated.statusCode).toBe(200);
  // If-None-Match wins over Range (RFC 9110 §13.2.2).
  expect((await get(url, { range: "bytes=0-1", "if-none-match": `"${SHA}"` })).statusCode).toBe(304);
});

test("I6: HEAD answers the headers without opening the object", async () => {
  const before = opened.length;
  const head = await app.inject({ method: "HEAD", url: `/api/games/example/items/${ID}/content`, headers: HOST });
  expect(head.statusCode).toBe(200);
  expect(head.body).toBe("");
  expect(head.headers).toMatchObject({ "content-length": "5", "accept-ranges": "bytes", etag: `"${SHA}"` });
  const headRange = await app.inject({
    method: "HEAD",
    url: `/api/games/example/items/${ID}/content`,
    headers: { ...HOST, range: "bytes=1-2" },
  });
  expect([headRange.statusCode, headRange.headers["content-range"]]).toEqual([206, "bytes 1-2/5"]);
  expect(opened.length).toBe(before);
});

test("L2 answers the ladder with its ETag", async () => {
  const response = await get("/api/games/example/grade-ladders/note");
  expect(response.statusCode).toBe(200);
  expect(response.headers.etag).toBe('"ladder-etag"');
  expect(response.json()).toMatchObject({ product_id: "note", source: "NONE", code_default: null });
});

function form(metadata: string, content: Buffer, order: "metadata-first" | "file-first" = "metadata-first") {
  const boundary = "b0undary";
  const field = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="metadata"\r\n\r\n${metadata}\r\n`);
  const file = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="content"; filename="n.txt"\r\nContent-Type: text/plain\r\n\r\n`,
    ),
    content,
    Buffer.from("\r\n"),
  ]);
  const parts = order === "metadata-first" ? [field, file] : [file, field];
  const payload = Buffer.concat([...parts, Buffer.from(`--${boundary}--\r\n`)]);
  return { payload, headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}

test("I11 reads the form, writes the objects between the two transactions, answers 201 then 200 with Location", async () => {
  const metadata = JSON.stringify({ product_id: "note", attributes: { title: "a" }, sources: [], import_key: "first" });
  const body = form(metadata, Buffer.from("bytes"));
  const created = await app.inject({
    method: "POST",
    url: "/api/games/example/items:import",
    headers: { ...HOST, "x-client": "CLI", ...body.headers },
    payload: body.payload,
  });
  expect(created.statusCode).toBe(201);
  expect(created.headers.location).toBe(`/api/games/example/items/${ID}`);
  expect(created.json()).toEqual(detail);
  expect(imports.at(-1)).toMatchObject({
    game_id: "example",
    metadata: { product_id: "note", import_key: "first" },
    content: { media_type: "text/plain" },
    report: null,
  });
  expect(Buffer.from(imports.at(-1)?.content.bytes ?? []).toString()).toBe("bytes");
  expect(written).toEqual(["text/plain:bytes"]);

  const again = form(metadata.replace("first", "again"), Buffer.from("bytes"));
  const replay = await app.inject({
    method: "POST",
    url: "/api/games/example/items:import",
    headers: { ...HOST, "x-client": "CLI", ...again.headers },
    payload: again.payload,
  });
  expect(replay.statusCode).toBe(200);
});

test("I11: a file over the limit is 413; metadata is validated as the ItemImportMetadata schema", async () => {
  const big = form(
    JSON.stringify({ product_id: "note", attributes: {}, sources: [], import_key: "k" }),
    Buffer.alloc(17, 1),
  );
  const tooLarge = await app.inject({
    method: "POST",
    url: "/api/games/example/items:import",
    headers: { ...HOST, "x-client": "CLI", ...big.headers },
    payload: big.payload,
  });
  expect(tooLarge.statusCode).toBe(413);
  expect(tooLarge.json()).toMatchObject({ code: "PAYLOAD_TOO_LARGE" });
  const bad = form(JSON.stringify({ product_id: "note", attributes: {}, sources: [] }), Buffer.from("x"));
  const invalid = await app.inject({
    method: "POST",
    url: "/api/games/example/items:import",
    headers: { ...HOST, "x-client": "CLI", ...bad.headers },
    payload: bad.payload,
  });
  expect(invalid.statusCode).toBe(400);
  expect(invalid.json()).toMatchObject({ errors: [{ pointer: "/metadata/import_key", code: "REQUIRED" }] });
});

test("I11: the content limit is the product's, read from metadata, which must come before the file (ADR-0042 §7)", async () => {
  const send = (body: ReturnType<typeof form>) =>
    app.inject({
      method: "POST",
      url: "/api/games/example/items:import",
      headers: { ...HOST, "x-client": "CLI", ...body.headers },
      payload: body.payload,
    });
  const metadata = (product: string) =>
    JSON.stringify({ product_id: product, attributes: {}, sources: [], import_key: `k-${product}` });
  expect((await send(form(metadata("big"), Buffer.alloc(30, 1)))).statusCode).toBe(201);
  const small = await send(form(metadata("note"), Buffer.alloc(30, 1)));
  expect([small.statusCode, small.json().code]).toEqual([413, "PAYLOAD_TOO_LARGE"]);
  const overCeiling = await send(form(metadata("big"), Buffer.alloc(33, 1)));
  expect(overCeiling.statusCode).toBe(413);
  const fileFirst = await send(form(metadata("big"), Buffer.alloc(30, 1), "file-first"));
  expect(fileFirst.statusCode).toBe(400);
  expect(fileFirst.headers.connection).toBe("close");
  expect(fileFirst.json()).toMatchObject({
    code: "INVALID_REQUEST",
    errors: [{ pointer: "/metadata", code: "REQUIRED" }],
  });
});

test("I9 answers 207 with one result per item, the held one with its holders; over 200 items is BATCH_LIMIT_EXCEEDED", async () => {
  const other = "0193a000-0000-7000-8000-000000abc999";
  const response = await app.inject({
    method: "POST",
    url: "/api/games/example/items:batch-delete",
    headers: { ...HOST, "x-client": "WORKBENCH" },
    payload: { item_ids: [ID, other] },
  });
  expect(response.statusCode).toBe(207);
  const { results } = response.json();
  expect(results[0]).toEqual({ id: ID, status: 204 });
  expect(results[1]).toMatchObject({
    id: other,
    status: 409,
    problem: { code: "ITEM_HAS_HOLDERS", holders: [{ kind: "ALBUM", id: "a1", name: "第一册" }] },
  });
  const tooMany = await app.inject({
    method: "POST",
    url: "/api/games/example/items:batch-delete",
    headers: { ...HOST, "x-client": "WORKBENCH" },
    payload: { item_ids: Array.from({ length: 201 }, (_, i) => `id-${i}`) },
  });
  expect(tooMany.statusCode).toBe(400);
  expect(tooMany.json().code).toBe("BATCH_LIMIT_EXCEEDED");
});

test("D1 is for the CLI only and needs the confirmation field", async () => {
  const fromWorkbench = await app.inject({
    method: "POST",
    url: "/api/games/example/items:clear",
    headers: { ...HOST, "x-client": "WORKBENCH" },
    payload: { product_id: "note", confirm: "note" },
  });
  expect(fromWorkbench.statusCode).toBe(400);
  const cleared = await app.inject({
    method: "POST",
    url: "/api/games/example/items:clear",
    headers: { ...HOST, "x-client": "CLI" },
    payload: { product_id: "note", confirm: "note" },
  });
  expect(cleared.statusCode).toBe(200);
  expect(cleared.json()).toEqual({ deleted: 3 });
});

test("I10 admits the export Job with 202 and Location; a known key replays with 200; ids are validated", async () => {
  exported.length = 0;
  const admitted = await app.inject({
    method: "POST",
    url: "/api/games/example/items:export",
    headers: { ...HOST, "x-client": "WORKBENCH", "idempotency-key": "k1" },
    payload: { item_ids: [ID] },
  });
  expect(admitted.statusCode).toBe(202);
  expect(admitted.headers.location).toBe(`/api/games/example/jobs/${JOB}`);
  expect(admitted.json()).toMatchObject({ id: JOB, type: "items.export", state: "QUEUED" });
  const replayed = await app.inject({
    method: "POST",
    url: "/api/games/example/items:export",
    headers: { ...HOST, "x-client": "WORKBENCH", "idempotency-key": "seen" },
    payload: { item_ids: [ID] },
  });
  expect(replayed.statusCode).toBe(200);
  expect(replayed.headers["idempotency-replayed"]).toBe("true");
  expect(exported).toEqual([
    { item_ids: [ID], idempotencyKey: "k1" },
    { item_ids: [ID], idempotencyKey: "seen" },
  ]);
  const unknown = await post("/api/games/example/items:export", { item_ids: ["missing"] });
  expect(unknown.statusCode).toBe(422);
  expect(unknown.json()).toMatchObject({ code: "VALIDATION_FAILED", errors: [{ pointer: "/item_ids/0" }] });
  expect((await post("/api/games/example/items:export", { item_ids: [] })).statusCode).toBe(400);
  const tooMany = await post("/api/games/example/items:export", {
    item_ids: Array.from({ length: 201 }, (_, i) => `id-${i}`),
  });
  expect(tooMany.statusCode).toBe(400);
});

test("D1 passes the holders' refusal through as 409 with holders[]", async () => {
  const held = await app.inject({
    method: "POST",
    url: "/api/games/example/items:clear",
    headers: { ...HOST, "x-client": "CLI" },
    payload: { product_id: "held", confirm: "held" },
  });
  expect(held.statusCode).toBe(409);
  expect(held.json()).toMatchObject({
    code: "ITEM_HAS_HOLDERS",
    holders: [{ kind: "ALBUM", id: "a1", name: "第一册" }],
  });
});

test("I18 accepts explicit decisions and rejects fabricated states and stale revision shapes", async () => {
  const send = (body: Record<string, unknown>, client = true) =>
    app.inject({
      method: "PUT",
      url: `/api/games/example/items/${ID}/review`,
      headers: { ...HOST, ...(client ? { "x-client": "WORKBENCH" } : {}) },
      payload: body,
    });
  expect((await send({ status: "APPROVED", revision: 0, note: "轮廓清楚" })).statusCode).toBe(204);
  expect((await send({ status: "PENDING", revision: 0 })).statusCode).toBe(400);
  expect((await send({ status: "REFERENCE", revision: 0 })).statusCode).toBe(400);
  expect((await send({ status: "REJECTED", revision: 0, tags: ["重复", "重复"] })).statusCode).toBe(400);
  expect((await send({ status: "APPROVED", revision: -1 })).statusCode).toBe(400);
  expect((await send({ status: "APPROVED" })).statusCode).toBe(400);
  expect((await send({ status: "APPROVED", revision: 0, note: "x".repeat(2001) })).statusCode).toBe(400);
  expect((await send({ status: "APPROVED", revision: 0 }, false)).statusCode).toBe(400);
});
