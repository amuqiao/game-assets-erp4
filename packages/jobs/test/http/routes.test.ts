// The platform's Job interface (J1–J3, J5–J9, J11, J12) through Fastify with the platform plugins; the engine is a fake
// (ADR-0037 http layer): status codes, `Location`, `Idempotency-Replayed`, `validate_only`, request validation, the
// game scoping of Jobs, the filters handed to the engine, and the batches' 207 results (workflows canceled after the
// transaction, only for the items that held).

import { Readable, Writable } from "node:stream";
import {
  AppError,
  createErrorRegistry,
  createHttpServer,
  createLogger,
  type HttpServer,
  PLATFORM_ERRORS,
  type Tx,
} from "@erp4/platform";
import { defineGame, type GameDeclaration, z } from "@erp4/sdk";
import { parse } from "content-disposition";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { SubmitRequest } from "../../src/application/admission.ts";
import type { AttemptView, JobView } from "../../src/application/queries.ts";
import { JOBS_ERRORS } from "../../src/contract/errors.ts";
import type { JobFilter, JobSort } from "../../src/infrastructure/store.ts";
import { type JobRouteDeps, jobRoutes } from "../../src/interface/routes.ts";

const HOST = { host: "127.0.0.1:5401" };
const ID = "0193a000-0000-7000-8000-000000000001";
const OTHER = "0193a000-0000-7000-8000-000000000002";
const errors = createErrorRegistry([...PLATFORM_ERRORS, ...JOBS_ERRORS]);
const allowed = { allowed: true };

const view = (id: string, gameId: string | null = "example"): JobView => ({
  id,
  game_id: gameId,
  type: "example.notes_write",
  state: "QUEUED",
  source: "CLI",
  source_ref: null,
  parent_job_id: null,
  root_job_id: id,
  call_key: null,
  child_count: 0,
  target: null,
  params: { title: "t" },
  basis: { fingerprint: "f" },
  inputs: [{ role: "previous", ref_kind: "ITEM", ref_id: "i1" }],
  outputs: { count: 2, first: { ref_kind: "ITEM", ref_id: "i2" } },
  result: null,
  failure: null,
  attempt: 1,
  progress: null,
  cost: null,
  priority: 5,
  idempotency_key: null,
  handled: false,
  created_at: new Date("2026-11-29T00:00:00Z"),
  started_at: null,
  finished_at: null,
  actions: { retry: allowed, cancel: allowed, set_handled: allowed, rerun: allowed },
});

const games: GameDeclaration[] = [
  defineGame({ id: "example", title: "示例", products: [], jobs: [] }),
  {
    ...defineGame({ id: "lab", title: "实验", products: [], jobs: [] }),
    jobs: [{ type: "chips.make" } as never],
  },
];

const opened: { jobId: string; name: string }[] = [];
const submitted: { request: SubmitRequest; validate: boolean }[] = [];
const handledCalls: { jobId: string; handled: boolean }[] = [];
const batchCalls: { kind: "retry" | "cancel" | "workflows"; ids: readonly string[]; gameId?: string }[] = [];
const events: string[] = [];
const listed: { filter: JobFilter; sort: readonly JobSort[]; page: { offset: number; limit: number } }[] = [];
const attempt: AttemptView = {
  id: "a1",
  attempt: 1,
  state: "FAILED",
  parent_attempt: null,
  auto_retries: 0,
  deadline: null,
  failure: { code: "JOB_TIMEOUT", title: "执行超时", hint: null, retryable: true },
  cost: null,
  started_at: new Date("2026-11-29T00:00:01Z"),
  finished_at: new Date("2026-11-29T00:00:02Z"),
};

const engine: JobRouteDeps["engine"] = {
  types: () =>
    [
      { type: "example.notes_write", visibility: "PUBLIC", params: z.strictObject({}) },
      { type: "jobs.sweep", visibility: "INTERNAL", params: z.strictObject({}) },
    ] as never,
  validate: async (_tx, request) => {
    submitted.push({ request, validate: true });
    if ((request.params as { title?: unknown }).title === "bad")
      throw new AppError("VALIDATION_FAILED", {
        errors: [{ pointer: "/params/title", code: "TOO_SHORT", message: "短" }],
      });
  },
  admit: async (_tx, request) => {
    submitted.push({ request, validate: false });
    return { job: { id: ID } as never, replayed: request.idempotency_key === "seen" };
  },
  readJob: async (_tx, id) => (id === ID ? view(ID) : id === OTHER ? view(OTHER, "lab") : undefined),
  listJobs: async (_tx, filter, sort, page) => {
    listed.push({ filter, sort, page });
    return { items: [view(ID)], total: 1 };
  },
  readAttempts: async () => [attempt],
  attemptSteps: async () => [
    {
      name: "execute#1",
      system_title: "执行",
      state: "FAILED",
      started_at: new Date("2026-11-29T00:00:01Z"),
      finished_at: new Date("2026-11-29T00:00:02Z"),
      error: { code: "JOB_TIMEOUT" },
    },
  ],
  cancel: async (id) => {
    if (id !== ID) throw new AppError("JOB_NOT_CANCELABLE");
  },
  retry: async () => ID,
  setHandled: async (jobId, handled) => {
    handledCalls.push({ jobId, handled });
    if (!handled) throw new AppError("JOB_NOT_HANDLEABLE");
  },
  // Each fake item: ID succeeds, OTHER is refused, anything else is not found (as the engine answers per item).
  retryEach: async (_tx, ids, gameId) => {
    batchCalls.push({ kind: "retry", ids, gameId });
    return ids.map((id) =>
      id === ID
        ? { ok: true, value: ID }
        : { ok: false, error: new AppError(id === OTHER ? "JOB_NOT_RETRYABLE" : "NOT_FOUND", { detail: id }) },
    );
  },
  cancelEach: async (_tx, ids, gameId) => {
    batchCalls.push({ kind: "cancel", ids, gameId });
    events.push("cancelEach");
    return {
      outcomes: ids.map((id) =>
        id === ID ? { ok: true, value: undefined } : { ok: false, error: new AppError("JOB_NOT_CANCELABLE") },
      ),
      workflows: ["w1"],
    };
  },
  cancelWorkflows: async (workflows) => {
    batchCalls.push({ kind: "workflows", ids: workflows });
    events.push("cancelWorkflows");
  },
  openFile: async (_tx, jobId, name) => {
    opened.push({ jobId, name });
    if (name === "gone.zip") throw new AppError("JOB_FILE_EXPIRED", { detail: name });
    if (name !== "册 1 (终版).zip") throw new AppError("JOB_FILE_NOT_FOUND", { detail: name });
    const bytes = Buffer.from("PK-bytes");
    return { name, media_type: "application/zip", size_bytes: bytes.byteLength, body: Readable.from([bytes]) };
  },
};

let app: HttpServer;
beforeAll(async () => {
  const logger = createLogger({ level: "fatal", destination: new Writable({ write: (_c, _e, done) => done() }) });
  app = await createHttpServer({ logger, errors, openapi: { title: "t", version: "0" } });
  const registry = { games, game: (id: string) => games.find((g) => g.id === id) };
  const database = {
    transaction: async <T>(work: (tx: Tx) => Promise<T>) => {
      const value = await work({} as Tx);
      events.push("commit");
      return value;
    },
  };
  for (const route of jobRoutes({ engine, database, registry, errors })) app.route(route);
  await app.ready();
});
afterAll(() => app.close());

const post = (url: string, payload?: unknown, headers: Record<string, string> = {}) =>
  app.inject({
    method: "POST",
    url,
    headers: { ...HOST, "x-client": "WORKBENCH", ...headers },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
const get = (url: string) => app.inject({ method: "GET", url, headers: HOST });

test("J3 accepts with 202 and Location; the request carries the game, source, priority and key", async () => {
  submitted.length = 0;
  const response = await post(
    "/api/games/example/jobs",
    { type: "example.notes_write", params: { title: "t" } },
    {
      "idempotency-key": "k1",
    },
  );
  expect(response.statusCode).toBe(202);
  expect(response.headers.location).toBe(`/api/games/example/jobs/${ID}`);
  expect(response.headers["idempotency-replayed"]).toBeUndefined();
  expect(response.json()).toMatchObject({
    id: ID,
    source_ref: null,
    outputs: { count: 2, first: { ref_kind: "ITEM", ref_id: "i2" } },
    created_at: "2026-11-29T00:00:00.000Z",
  });
  expect(submitted).toEqual([
    {
      validate: false,
      request: {
        game_id: "example",
        type: "example.notes_write",
        params: { title: "t" },
        priority: 5,
        source: "WORKBENCH",
        request_id: expect.any(String),
        idempotency_key: "k1",
      },
    },
  ]);
});

test("J3 replays a known key with 200 and Idempotency-Replayed", async () => {
  const response = await post(
    "/api/games/example/jobs",
    { type: "example.notes_write", params: {} },
    { "idempotency-key": "seen" },
  );
  expect(response.statusCode).toBe(200);
  expect(response.headers["idempotency-replayed"]).toBe("true");
  expect(response.json()).toMatchObject({ id: ID });
});

test("J3 validate_only answers ok or the engine's problem, never admits", async () => {
  submitted.length = 0;
  const ok = await post("/api/games/example/jobs?validate_only=true", {
    type: "example.notes_write",
    params: { title: "t" },
  });
  expect(ok.statusCode).toBe(200);
  expect(ok.json()).toEqual({ ok: true });
  const bad = await post("/api/games/example/jobs?validate_only=true", {
    type: "example.notes_write",
    params: { title: "bad" },
  });
  expect(bad.statusCode).toBe(422);
  expect(bad.json()).toMatchObject({ code: "VALIDATION_FAILED", errors: [{ pointer: "/params/title" }] });
  expect(submitted.map((s) => s.validate)).toEqual([true, true]);
});

test("J3 refuses a malformed body (400) and another game's type (422)", async () => {
  const malformed = await post("/api/games/example/jobs", { type: "example.notes_write", params: {}, extra: 1 });
  expect(malformed.statusCode).toBe(400);
  expect(malformed.json()).toMatchObject({ code: "INVALID_REQUEST", errors: [{ pointer: "/extra" }] });
  const foreign = await post("/api/games/example/jobs", { type: "chips.make", params: {} });
  expect(foreign.statusCode).toBe(422);
  expect(foreign.json()).toMatchObject({ code: "JOB_TYPE_NOT_FOUND" });
});

test("J2 reads a Job of this game; another game's Job and unknown ids are 404", async () => {
  expect((await get(`/api/games/example/jobs/${ID}`)).statusCode).toBe(200);
  expect((await get(`/api/games/example/jobs/${OTHER}`)).json()).toMatchObject({ status: 404, code: "NOT_FOUND" });
  expect((await get("/api/games/example/jobs/nope")).statusCode).toBe(404);
});

test("J1 hands its filters, sort and page to the engine; visibility defaults to public types", async () => {
  listed.length = 0;
  const response = await get(
    "/api/games/example/jobs?state=FAILED&state=RUNNING&root_only=true&output_type=card&output_type_known=true&output_ref_kind=ITEM&output_ref_id=i2&q=ABC&sort=-finished_at&page=2&page_size=10",
  );
  expect(response.statusCode).toBe(200);
  expect(response.json()).toMatchObject({ total: 1, page: 2, page_size: 10, items: [{ id: ID }] });
  expect(listed).toEqual([
    {
      filter: {
        game_id: "example",
        exclude_types: ["jobs.sweep"],
        states: ["FAILED", "RUNNING"],
        root_only: true,
        output_type: "card",
        output_type_known: true,
        output_ref: { kind: "ITEM", id: "i2" },
        id_suffix: "abc",
      },
      sort: [{ key: "finished_at", desc: true }],
      page: { offset: 10, limit: 10 },
    },
  ]);
  await get("/api/games/example/jobs?scope=PLATFORM&visibility=INTERNAL");
  expect(listed[1]?.filter).toEqual({ game_id: null, types: ["jobs.sweep"] });
});

test("J1 refuses half a reference pair", async () => {
  const response = await get("/api/games/example/jobs?output_ref_id=i2");
  expect(response.statusCode).toBe(400);
  expect(response.json()).toMatchObject({ code: "INVALID_REQUEST", errors: [{ pointer: "/query/output_ref_kind" }] });
});

test("J5 retries with 202 and Location of the root; J6 cancels with 200 or the engine's refusal", async () => {
  const retried = await post(`/api/games/example/jobs/${ID}:retry`, {});
  expect(retried.statusCode).toBe(202);
  expect(retried.headers.location).toBe(`/api/games/example/jobs/${ID}`);
  expect((await post(`/api/games/example/jobs/${ID}:cancel`)).statusCode).toBe(200);
  expect((await post(`/api/games/lab/jobs/${OTHER}:cancel`)).json()).toMatchObject({
    status: 409,
    code: "JOB_NOT_CANCELABLE",
  });
});

test("J11 lists attempts with their steps", async () => {
  const response = await get(`/api/games/example/jobs/${ID}/attempts`);
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({
    items: [
      {
        attempt: 1,
        state: "FAILED",
        started_at: "2026-11-29T00:00:01.000Z",
        finished_at: "2026-11-29T00:00:02.000Z",
        failure: { code: "JOB_TIMEOUT", title: "执行超时", hint: null, retryable: true },
        cost: null,
        topology: { nodes: [{ id: "step:0", step_index: 0 }], edges: [] },
        steps: [
          {
            name: "execute#1",
            system_title: "执行",
            state: "FAILED",
            started_at: "2026-11-29T00:00:01.000Z",
            finished_at: "2026-11-29T00:00:02.000Z",
            error: { code: "JOB_TIMEOUT" },
          },
        ],
      },
    ],
    total: 1,
    page: 1,
    page_size: 50,
  });
});

test("J12 streams the file as an attachment with an ASCII fallback and the RFC 5987 UTF-8 name", async () => {
  opened.length = 0;
  const name = "册 1 (终版).zip";
  const response = await get(`/api/games/example/jobs/${ID}/files/${encodeURIComponent(name)}`);
  expect(response.statusCode).toBe(200);
  expect(response.headers["content-type"]).toBe("application/zip");
  expect(response.headers["content-length"]).toBe("8");
  const disposition = parse(String(response.headers["content-disposition"]));
  expect(disposition.type).toBe("attachment");
  expect(disposition.parameters.filename).toBe("册 1 (终版).zip");
  expect(response.body).toBe("PK-bytes");
  expect(opened).toEqual([{ jobId: ID, name }]);
});

test("J12 answers the engine's 404 and 410, and 404 for another game's Job before reading any file", async () => {
  opened.length = 0;
  const missing = await get(`/api/games/example/jobs/${ID}/files/other.zip`);
  expect(missing.statusCode).toBe(404);
  expect(missing.json()).toMatchObject({ code: "JOB_FILE_NOT_FOUND" });
  const expired = await get(`/api/games/example/jobs/${ID}/files/gone.zip`);
  expect(expired.statusCode).toBe(410);
  expect(expired.json()).toMatchObject({ code: "JOB_FILE_EXPIRED", title: "文件已过期" });
  const foreign = await get(`/api/games/example/jobs/${OTHER}/files/gone.zip`);
  expect(foreign.statusCode).toBe(404);
  expect(foreign.json()).toMatchObject({ code: "NOT_FOUND" });
  expect(opened.map((o) => o.name)).toEqual(["other.zip", "gone.zip"]);
});

const patch = (url: string, payload: unknown, type = "application/merge-patch+json") =>
  app.inject({
    method: "PATCH",
    url,
    headers: { ...HOST, "x-client": "WORKBENCH", "content-type": type },
    payload: JSON.stringify(payload),
  });

test("J7 sets the handled mark through the engine and answers the Job; refusals and other games' Jobs are problems", async () => {
  handledCalls.length = 0;
  const marked = await patch(`/api/games/example/jobs/${ID}`, { handled: true });
  expect(marked.statusCode).toBe(200);
  expect(marked.json()).toMatchObject({ id: ID });
  expect((await patch(`/api/games/example/jobs/${ID}`, { handled: false })).json()).toMatchObject({
    status: 409,
    code: "JOB_NOT_HANDLEABLE",
  });
  expect((await patch(`/api/games/example/jobs/${OTHER}`, { handled: true })).statusCode).toBe(404);
  expect((await patch(`/api/games/example/jobs/${ID}`, { handled: true, state: "X" })).statusCode).toBe(400);
  expect(handledCalls).toEqual([
    { jobId: ID, handled: true },
    { jobId: ID, handled: false },
  ]);
});

test("J8 answers 207 with one result per id in request order: 202 for a retried Job, the problem otherwise", async () => {
  batchCalls.length = 0;
  const response = await post("/api/games/example/jobs:batch-retry", { job_ids: [OTHER, ID, "nope"] });
  expect(response.statusCode).toBe(207);
  expect(response.json()).toMatchObject({
    results: [
      { id: OTHER, status: 409, problem: { code: "JOB_NOT_RETRYABLE" } },
      { id: ID, status: 202 },
      { id: "nope", status: 404, problem: { code: "NOT_FOUND" } },
    ],
  });
  expect(response.json().results[1]).toEqual({ id: ID, status: 202 });
  expect(batchCalls).toEqual([{ kind: "retry", ids: [OTHER, ID, "nope"], gameId: "example" }]);
});

test("J9 answers 207 and cancels the held items' workflows after the transaction committed", async () => {
  batchCalls.length = 0;
  events.length = 0;
  const response = await post("/api/games/example/jobs:batch-cancel", { job_ids: [ID, OTHER] });
  expect(response.statusCode).toBe(207);
  expect(response.json()).toMatchObject({
    results: [
      { id: ID, status: 200 },
      { id: OTHER, status: 409, problem: { code: "JOB_NOT_CANCELABLE" } },
    ],
  });
  expect(events).toEqual(["cancelEach", "commit", "cancelWorkflows"]);
  expect(batchCalls.at(-1)).toEqual({ kind: "workflows", ids: ["w1"] });
});

test("J8 / J9 refuse an empty batch (400) and more than 200 ids (400 BATCH_LIMIT_EXCEEDED) for the whole request", async () => {
  batchCalls.length = 0;
  expect((await post("/api/games/example/jobs:batch-retry", { job_ids: [] })).statusCode).toBe(400);
  const over = await post("/api/games/example/jobs:batch-cancel", {
    job_ids: Array.from({ length: 201 }, (_, i) => `j${i}`),
  });
  expect(over.statusCode).toBe(400);
  expect(over.json()).toMatchObject({ code: "BATCH_LIMIT_EXCEEDED" });
  expect((await post("/api/games/nope/jobs:batch-retry", { job_ids: [ID] })).statusCode).toBe(404);
  expect(batchCalls).toEqual([]);
});
