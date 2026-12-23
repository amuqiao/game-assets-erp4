// A1–A4, A6–A12, A14, A16–A19, G6 and G7 through Fastify with the platform plugins; the use cases are fakes (ADR-0037
// http layer): request validation, status codes, headers (ETag, Location, If-Match and Idempotency-Key handed through,
// Idempotency-Replayed, merge-patch), the `validate_only` switch, and problems mapped to their statuses (412 / 428 /
// 409 / 422 with their members).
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
import { ALBUMS_ERRORS } from "../../contract/errors.ts";
import type { Album } from "../../contract/schemas.ts";
import { type AlbumsUseCases, albumsRoutes } from "../../interface/routes.ts";

const HOST = { host: "127.0.0.1:5401" };
const WRITE = { ...HOST, "x-client": "CLI" };
const ID = "0193a000-0000-7000-8000-000000000a01";
const ETAG = '"rev-3"';
const errors = createErrorRegistry([...PLATFORM_ERRORS, ...ALBUMS_ERRORS]);

const allowed = { allowed: true };
const album: Album = {
  id: ID,
  name: "第一册",
  exporter: "zip",
  manifest: null,
  state: "DRAFT",
  revision: 3,
  slots: [
    {
      id: "s1",
      name: "第 1 位",
      requirements: [{ product_id: "note", count: 2 }],
      spec: null,
      conditions: [],
      state: "ACTIVE",
      title: null,
      brief: null,
      target: "第 1 位",
      part: null,
      variant: 1,
    },
  ],
  archives: [],
  release_formats: [],
  published_at: null,
  created_at: "2026-11-29T00:00:00.000Z",
  deleted_at: null,
  actions: { edit: allowed, withdraw: allowed, allocate: allowed, copy: allowed, delete: allowed },
};
const head = { view: album, etag: ETAG };

const job = (id: string, action: string) => ({
  id,
  type: `albums.${action}`,
  state: "QUEUED" as const,
  source: "CLI" as const,
  source_ref: null,
  parent_job_id: null,
  root_job_id: id,
  call_key: null,
  child_count: 0,
  target: { kind: "ALBUM" as const, id: ID, action },
  params: { album_id: ID },
  basis: {},
  inputs: [],
  outputs: { count: 0, first: null },
  result: null,
  failure: null,
  attempt: 1,
  progress: null,
  cost: null,
  priority: 5,
  idempotency_key: null,
  handled: false,
  created_at: "2026-11-29T00:00:00.000Z",
  started_at: null,
  finished_at: null,
  actions: { retry: allowed, cancel: allowed, set_handled: allowed, rerun: allowed },
});
const page = <T>(items: T[]) => ({ items, total: items.length, page: 1, page_size: 50 });

const calls: unknown[] = [];
const guarded = (ifMatch: string | undefined, optional = false) => {
  calls.push(ifMatch);
  checkIfMatch(ifMatch, ETAG, { optional });
};

const useCases: AlbumsUseCases = {
  requireGame: (gameId) => {
    if (gameId !== "example") throw new AppError("GAME_NOT_FOUND", { detail: gameId });
  },
  list: async (_tx, _game, query) => {
    calls.push(query);
    return { items: [], total: 0, page: query.page, page_size: query.page_size };
  },
  create: async (_tx, _game, body) => {
    if (body.slots?.[0]?.requirements[0]?.count === 0)
      throw new AppError("VALIDATION_FAILED", {
        errors: [{ pointer: "/slots/0/requirements/0/count", code: "OUT_OF_RANGE", message: "数量至少为 1" }],
      });
    return head;
  },
  get: async (_tx, _game, albumId) => {
    if (albumId !== ID) throw new AppError("NOT_FOUND");
    return head;
  },
  rename: async (_tx, _game, _album, ifMatch, name) => {
    guarded(ifMatch);
    return { view: { ...album, name, revision: 4 }, etag: '"rev-4"' };
  },
  remove: async (_tx, _game, _album, ifMatch) => guarded(ifMatch),
  setSlots: async (_tx, _game, _album, input) => {
    guarded(input.ifMatch, input.validateOnly);
    if (input.validateOnly)
      return {
        kind: "CHECKED",
        removed: [{ slot_id: "s1", cell_id: "c2", item: { id: "i2", purged: true } }],
      };
    return { kind: "WRITTEN", head: { view: { ...album, revision: 4 }, etag: '"rev-4"' } };
  },
  publish: async (_tx, _game, _album, ifMatch) => {
    guarded(ifMatch);
    throw new AppError("ALBUM_NOT_FULL", { detail: "还有 1 格未填" });
  },
  withdraw: async (_tx, _game, _album, ifMatch) => {
    guarded(ifMatch);
    throw new AppError("ALBUM_NOT_PUBLISHED");
  },
  applyManifest: async (_tx, _game, request, validateOnly) => {
    calls.push({ pack: request.manifest.pack, validateOnly });
    const diff = { added: [], updated: [], renamed: [], stale: [], revived: [], product_changed: [], conflicts: [] };
    if (request.base_digest === "bad") throw new AppError("ALBUM_MANIFEST_DIGEST_MISMATCH");
    if (validateOnly) return { kind: "CHECKED", digest: "d1", diff };
    return { kind: "WRITTEN", head, digest: "d1", diff, created: request.manifest.pack === "new" };
  },
  copy: async (_tx, _game, _album, name) => ({
    view: { ...album, id: "copy-1", name: name ?? "第一册 副本" },
    etag: '"c"',
  }),
  cells: async () => ({
    review_digest: "a".repeat(64),
    review_album: { notes: [], name: album.name, slots: album.slots.map(({ id, name }) => ({ id, name })) },
    cells: [{ id: "c1", slot_id: "s1", product_id: "note", item: null }],
    actions: {
      publish: { allowed: false, reason_code: "ALBUM_NOT_FULL", reason: "还有 1 格未填" },
      export: { allowed: false, reason_code: "ALBUM_NOT_PUBLISHED", reason: "册不是已发布状态" },
    },
    problems: [{ slot_index: 0, cell_id: "c1", code: "CELL_SPEC_MISMATCH", message: "不满足条件" }],
  }),
  setCells: async (_tx, _game, _album, changes) => {
    if (changes[0]?.item_id === "taken")
      throw new AppError("ALBUM_CELL_CONFLICT", {
        extensions: {
          conflicts: [
            { cell_id: "c1", reason_code: "ITEM_ALREADY_IN_ALBUM", expected_item_id: null, actual_item_id: null },
          ],
        },
      });
    return { cells: [{ id: "c1", slot_id: "s1", product_id: "note", item: null }], sources: [] };
  },
  placements: async (_tx, _game, query) => ({ items: [], total: 0, page: query.page, page_size: query.page_size }),
  candidates: async (_tx, _game, _album, query) => {
    calls.push(query);
    return { items: [], total: 0, page: query.page, page_size: query.page_size };
  },
  allocate: async (_tx, _game, _album, input) => {
    calls.push(input);
    guarded(input.ifMatch, input.validateOnly);
    if (input.body.allocator === "nope") throw new AppError("ALLOCATOR_NOT_FOUND", { detail: "nope" });
    if (input.validateOnly) return { kind: "CHECKED" };
    return { kind: "ADMITTED", job: job("job-a", "allocate"), replayed: input.idempotencyKey === "again" };
  },
  applyPlan: async (_tx, _game, _album, input) => {
    calls.push(input);
    guarded(input.ifMatch, input.validateOnly);
    if (input.jobId === "stale")
      throw new AppError("ALLOCATION_PLAN_STALE", {
        extensions: {
          conflicts: [
            { cell_id: "c1", reason_code: "CELL_ITEM_CHANGED", expected_item_id: null, actual_item_id: "i9" },
          ],
        },
      });
    if (input.jobId === "other") throw new AppError("ALLOCATION_PLAN_INVALID", { detail: "other" });
    if (input.validateOnly) return { kind: "CHECKED" };
    return { kind: "WRITTEN", head: { view: { ...album, revision: 4 }, etag: '"rev-4"' } };
  },
  exportAlbum: async (_tx, _game, _album, input) => {
    calls.push(input);
    if (input.format === "nope") throw new AppError("EXPORTER_NOT_FOUND", { detail: "nope" });
    return { kind: "ADMITTED", job: job("job-e", "export"), replayed: false };
  },
  allocators: () =>
    page([
      {
        id: "recommended_first",
        title: "推荐优先",
        description: "d",
        origin: "PLATFORM" as const,
        product_ids: [],
        default: false,
      },
    ]),
  exporters: () =>
    page([
      {
        album_kind: "GENERAL" as const,
        format: "zip",
        title: "通用 ZIP",
        description: "d",
        origin: "PLATFORM" as const,
      },
    ]),
};

let app: HttpServer;
beforeAll(async () => {
  const logger = createLogger({ level: "fatal", destination: new Writable({ write: (_c, _e, done) => done() }) });
  app = await createHttpServer({ logger, errors, openapi: { title: "t", version: "0" } });
  const routes = albumsRoutes({
    registry: { game: (id) => (id === "example" ? ({ id } as never) : undefined) },
    database: { transaction: (work) => work({} as Tx) },
    useCases,
  });
  for (const route of routes) app.route(route);
  await app.ready();
});
afterAll(() => app.close());

const url = (path: string) => `/api/games/example${path}`;

test("A2 creates with 201, ETag and Location; a business rule failure is 422 with pointers", async () => {
  const created = await app.inject({
    method: "POST",
    url: url("/albums"),
    headers: WRITE,
    payload: {
      name: "第一册",
      exporter: "zip",
      slots: [{ name: "第 1 位", requirements: [{ product_id: "note", count: 2 }] }],
    },
  });
  expect(created.statusCode).toBe(201);
  expect(created.headers.etag).toBe(ETAG);
  expect(created.headers.location).toBe(`/api/games/example/albums/${ID}`);
  expect(created.json()).toEqual(album);

  const invalid = await app.inject({
    method: "POST",
    url: url("/albums"),
    headers: WRITE,
    payload: {
      name: "第一册",
      exporter: "zip",
      slots: [{ name: "位", requirements: [{ product_id: "note", count: 0 }] }],
    },
  });
  expect(invalid.statusCode).toBe(422);
  expect(invalid.json()).toMatchObject({
    code: "VALIDATION_FAILED",
    errors: [{ pointer: "/slots/0/requirements/0/count", code: "OUT_OF_RANGE" }],
  });

  const shape = await app.inject({ method: "POST", url: url("/albums"), headers: WRITE, payload: { name: " " } });
  expect(shape.statusCode).toBe(400);
});

test("A3 answers the head with its ETag; an unknown album is 404", async () => {
  const found = await app.inject({ method: "GET", url: url(`/albums/${ID}`), headers: HOST });
  expect(found.statusCode).toBe(200);
  expect(found.headers.etag).toBe(ETAG);
  const missing = await app.inject({ method: "GET", url: url("/albums/nope"), headers: HOST });
  expect(missing.statusCode).toBe(404);
});

test("A4 renames through merge-patch: If-Match handed through, missing 428, stale 412, success with the new ETag", async () => {
  const patch = (headers: Record<string, string>) =>
    app.inject({
      method: "PATCH",
      url: url(`/albums/${ID}`),
      headers: { ...WRITE, "content-type": "application/merge-patch+json", ...headers },
      payload: JSON.stringify({ name: "新名" }),
    });
  const missing = await patch({});
  expect(missing.statusCode).toBe(428);
  expect(missing.json()).toMatchObject({ code: "PRECONDITION_REQUIRED" });
  const stale = await patch({ "if-match": '"rev-2"' });
  expect(stale.statusCode).toBe(412);
  expect(stale.json()).toMatchObject({ code: "PRECONDITION_FAILED" });
  const renamed = await patch({ "if-match": ETAG });
  expect(renamed.statusCode).toBe(200);
  expect(renamed.headers.etag).toBe('"rev-4"');
  expect(renamed.json()).toMatchObject({ name: "新名", revision: 4 });
});

test("A7 deletes with 204", async () => {
  const deleted = await app.inject({
    method: "DELETE",
    url: url(`/albums/${ID}`),
    headers: { ...WRITE, "if-match": ETAG },
  });
  expect(deleted.statusCode).toBe(204);
  expect(deleted.body).toBe("");
});

test("A6 answers the preview with validate_only (If-Match optional) and the head otherwise (If-Match required)", async () => {
  const slots = { slots: [{ id: "s1", name: "第 1 位", requirements: [{ product_id: "note", count: 1 }] }] };
  const preview = await app.inject({
    method: "POST",
    url: url(`/albums/${ID}:set-slots?validate_only=true`),
    headers: WRITE,
    payload: slots,
  });
  expect(preview.statusCode).toBe(200);
  expect(preview.json()).toEqual({
    ok: true,
    removed: [{ slot_id: "s1", cell_id: "c2", item: { id: "i2", purged: true } }],
  });

  const missing = await app.inject({
    method: "POST",
    url: url(`/albums/${ID}:set-slots`),
    headers: WRITE,
    payload: slots,
  });
  expect(missing.statusCode).toBe(428);
  const written = await app.inject({
    method: "POST",
    url: url(`/albums/${ID}:set-slots`),
    headers: { ...WRITE, "if-match": ETAG },
    payload: slots,
  });
  expect(written.statusCode).toBe(200);
  expect(written.headers.etag).toBe('"rev-4"');
  expect(written.json()).toMatchObject({ revision: 4 });
});

test("A8 / A9 map business refusals to 409 with the specific reason", async () => {
  const publish = await app.inject({
    method: "POST",
    url: url(`/albums/${ID}:publish`),
    headers: { ...WRITE, "if-match": ETAG },
  });
  expect(publish.statusCode).toBe(409);
  expect(publish.json()).toMatchObject({ code: "ALBUM_NOT_FULL", detail: "还有 1 格未填" });
  const withdraw = await app.inject({
    method: "POST",
    url: url(`/albums/${ID}:withdraw`),
    headers: { ...WRITE, "if-match": '"old"' },
  });
  expect(withdraw.statusCode).toBe(412);
});

test("A10 copies with 201 and Location of the new draft", async () => {
  const copied = await app.inject({ method: "POST", url: url(`/albums/${ID}:copy`), headers: WRITE, payload: {} });
  expect(copied.statusCode).toBe(201);
  expect(copied.headers.location).toBe("/api/games/example/albums/copy-1");
  expect(copied.json()).toMatchObject({ name: "第一册 副本" });
});

test("A11 answers the cells and the filling-dependent actions, without ETag", async () => {
  const cells = await app.inject({ method: "GET", url: url(`/albums/${ID}/cells`), headers: HOST });
  expect(cells.statusCode).toBe(200);
  expect(cells.headers.etag).toBeUndefined();
  expect(cells.json().actions.publish).toMatchObject({ allowed: false, reason_code: "ALBUM_NOT_FULL" });
  expect(cells.json().problems).toEqual([
    { slot_index: 0, cell_id: "c1", code: "CELL_SPEC_MISMATCH", message: "不满足条件" },
  ]);
});

test("A12 answers the changed cells; a conflict is 409 with conflicts[]; a request of more than 200 changes is 400", async () => {
  const set = (item: string | null) =>
    app.inject({
      method: "POST",
      url: url(`/albums/${ID}:set-cells`),
      headers: WRITE,
      payload: { changes: [{ cell_id: "c1", expected_item_id: null, item_id: item }] },
    });
  const ok = await set(null);
  expect(ok.statusCode).toBe(200);
  expect(ok.json()).toEqual({ sources: [], cells: [{ id: "c1", slot_id: "s1", product_id: "note", item: null }] });
  const conflict = await set("taken");
  expect(conflict.statusCode).toBe(409);
  expect(conflict.json()).toMatchObject({
    code: "ALBUM_CELL_CONFLICT",
    conflicts: [{ cell_id: "c1", reason_code: "ITEM_ALREADY_IN_ALBUM" }],
  });
  const tooMany = await app.inject({
    method: "POST",
    url: url(`/albums/${ID}:set-cells`),
    headers: WRITE,
    payload: {
      changes: Array.from({ length: 201 }, (_, i) => ({ cell_id: `c${i}`, expected_item_id: null, item_id: null })),
    },
  });
  expect(tooMany.statusCode).toBe(400);
});

test("A1 parses filters and sort; A18 needs item_id; A19 defaults to the business picking order", async () => {
  const list = await app.inject({
    method: "GET",
    url: url("/albums?id=first&id=second&state=DRAFT&state=PUBLISHED&filled=true&sort=-updated_at&page_size=10"),
    headers: HOST,
  });
  expect(list.statusCode).toBe(200);
  expect(calls.at(-1)).toMatchObject({
    id: ["first", "second"],
    state: ["DRAFT", "PUBLISHED"],
    filled: true,
    sort: ["-updated_at"],
    page_size: 10,
  });
  const badSort = await app.inject({ method: "GET", url: url("/albums?sort=revision"), headers: HOST });
  expect(badSort.statusCode).toBe(400);

  expect(
    (await app.inject({ method: "GET", url: url("/album-placements?item_id=i1"), headers: HOST })).statusCode,
  ).toBe(200);
  expect((await app.inject({ method: "GET", url: url("/album-placements"), headers: HOST })).statusCode).toBe(400);

  const candidates = await app.inject({
    method: "POST",
    url: url(`/albums/${ID}/candidates:search`),
    headers: WRITE,
    payload: { product_id: "note" },
  });
  expect(candidates.statusCode).toBe(200);
  expect(calls.at(-1)).toMatchObject({ product_id: "note", sort: ["-recommended", "-created_at"], page: 1 });
  const noProduct = await app.inject({
    method: "POST",
    url: url(`/albums/${ID}/candidates:search`),
    headers: WRITE,
    payload: {},
  });
  expect(noProduct.statusCode).toBe(400);
});

test("an unknown game is refused before the use case runs", async () => {
  const response = await app.inject({ method: "GET", url: "/api/games/nope/albums", headers: HOST });
  expect(response.statusCode).toBe(404);
  expect(response.json()).toMatchObject({ code: "GAME_NOT_FOUND" });
});

test("A14 admits with 202 + Job and Location; a same-key replay is 200 with Idempotency-Replayed; validate_only is 200 ok", async () => {
  const allocate = (query: string, headers: Record<string, string>, body: object = { mode: "EMPTY_ONLY" }) =>
    app.inject({
      method: "POST",
      url: url(`/albums/${ID}:allocate${query}`),
      headers: { ...WRITE, ...headers },
      payload: body,
    });
  const accepted = await allocate("", { "if-match": ETAG, "idempotency-key": "k1" });
  expect(accepted.statusCode).toBe(202);
  expect(accepted.headers.location).toBe("/api/games/example/jobs/job-a");
  expect(accepted.json()).toMatchObject({ id: "job-a", target: { kind: "ALBUM", id: ID, action: "allocate" } });
  expect(calls.at(-2)).toMatchObject({ idempotencyKey: "k1", validateOnly: false, body: { mode: "EMPTY_ONLY" } });
  const replay = await allocate("", { "if-match": ETAG, "idempotency-key": "again" });
  expect(replay.statusCode).toBe(200);
  expect(replay.headers["idempotency-replayed"]).toBe("true");
  const checked = await allocate("?validate_only=true", {}, { mode: "ALL", allocator: "card_curve" });
  expect(checked.statusCode).toBe(200);
  expect(checked.json()).toEqual({ ok: true });
  expect((await allocate("", {})).statusCode).toBe(428);
  expect((await allocate("", { "if-match": '"old"' })).statusCode).toBe(412);
  const unknown = await allocate("", { "if-match": ETAG }, { mode: "ALL", allocator: "nope" });
  expect(unknown.statusCode).toBe(422);
  expect(unknown.json()).toMatchObject({ code: "ALLOCATOR_NOT_FOUND" });
  expect((await allocate("", { "if-match": ETAG }, { mode: "SOME" })).statusCode).toBe(400);
});

test("A16 answers the head with its new ETag, ok for validate_only, 409 with conflicts[] or 422 for another Job", async () => {
  const apply = (query: string, headers: Record<string, string>, jobId = "job-a") =>
    app.inject({
      method: "POST",
      url: url(`/albums/${ID}:apply-plan${query}`),
      headers: { ...WRITE, ...headers },
      payload: { job_id: jobId },
    });
  const applied = await apply("", { "if-match": ETAG });
  expect(applied.statusCode).toBe(200);
  expect(applied.headers.etag).toBe('"rev-4"');
  expect(applied.json()).toMatchObject({ revision: 4 });
  const checked = await apply("?validate_only=true", {});
  expect(checked.statusCode).toBe(200);
  expect(checked.json()).toEqual({ ok: true });
  const stale = await apply("", { "if-match": ETAG }, "stale");
  expect(stale.statusCode).toBe(409);
  expect(stale.json()).toMatchObject({
    code: "ALLOCATION_PLAN_STALE",
    conflicts: [{ cell_id: "c1", reason_code: "CELL_ITEM_CHANGED", actual_item_id: "i9" }],
  });
  expect((await apply("", { "if-match": ETAG }, "other")).statusCode).toBe(422);
  expect((await apply("", {})).statusCode).toBe(428);
});

test("A17 admits with 202 + Job; an unknown format is 422; a missing format means the album's exporter", async () => {
  const exported = (payload: object, headers: Record<string, string> = {}) =>
    app.inject({ method: "POST", url: url(`/albums/${ID}:export`), headers: { ...WRITE, ...headers }, payload });
  const accepted = await exported({ format: "zip" }, { "idempotency-key": "e1" });
  expect(accepted.statusCode).toBe(202);
  expect(accepted.headers.location).toBe("/api/games/example/jobs/job-e");
  expect(calls.at(-1)).toEqual({ idempotencyKey: "e1", format: "zip" });
  const image = { slot_id: "s1", format: "JPEG", quality: 85 };
  expect(
    (await exported({ format: "asset-pack", image_export: image }, { "idempotency-key": "photo" })).statusCode,
  ).toBe(202);
  expect(calls.at(-1)).toEqual({ idempotencyKey: "photo", format: "asset-pack", imageExport: image });
  expect((await exported({ format: "asset-pack", image_export: { ...image, quality: 101 } })).statusCode).toBe(400);
  expect((await exported({ format: "nope" })).statusCode).toBe(422);
  expect((await exported({ format: 1 })).statusCode).toBe(400);
  expect((await exported({}, { "idempotency-key": "e2" })).statusCode).toBe(202);
  expect(calls.at(-1)).toEqual({ idempotencyKey: "e2", format: undefined });
});

test("G6 / G7 list the platform's items (pages, no transaction needed)", async () => {
  const allocators = await app.inject({ method: "GET", url: url("/allocators"), headers: HOST });
  expect(allocators.statusCode).toBe(200);
  expect(allocators.json().items[0]).toMatchObject({ id: "recommended_first", origin: "PLATFORM", product_ids: [] });
  const exporters = await app.inject({ method: "GET", url: url("/exporters?page_size=5"), headers: HOST });
  expect(exporters.statusCode).toBe(200);
  expect(exporters.json().items[0]).toMatchObject({ format: "zip", origin: "PLATFORM" });
});

const manifest = (pack: string, extra: object = {}) => ({
  exporter: "zip",
  manifest: { format: "erp4.slot-manifest/1", game_id: "example", pack, slots: [], ...extra },
});

test("A20 creates with 201, ETag and Location; an existing pack answers 200; validate_only answers ok with the diff", async () => {
  const post = (payload: object, query = "") =>
    app.inject({ method: "POST", url: url(`/albums:apply-manifest${query}`), headers: WRITE, payload });
  const created = await post(manifest("new"));
  expect(created.statusCode).toBe(201);
  expect(created.headers.etag).toBe(ETAG);
  expect(created.headers.location).toBe(`/api/games/example/albums/${ID}`);
  expect(created.json()).toMatchObject({ album: { id: ID }, digest: "d1", diff: { added: [] } });
  const existing = await post({ ...manifest("old"), base_digest: "d0" });
  expect(existing.statusCode).toBe(200);
  expect(existing.json()).toMatchObject({ digest: "d1" });
  const checked = await post(manifest("old"), "?validate_only=true");
  expect(checked.statusCode).toBe(200);
  expect(checked.json()).toMatchObject({ ok: true, digest: "d1" });
  expect((await post({ ...manifest("old"), base_digest: "bad" })).json()).toMatchObject({
    code: "ALBUM_MANIFEST_DIGEST_MISMATCH",
  });
  // The shape is the contract: another format is a 400.
  expect((await post(manifest("old", { format: "other/1" }))).statusCode).toBe(400);
});
