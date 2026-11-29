// The host as the processes run it, on PostgreSQL + MinIO: migrations, assembly with the example game, the engine
// launched in this process, the start-up product sync, G2/G3 and Y1 over real data, and the example's fixture Job
// submitted through the jobs service modules receive (HTTP submission, J3, is M2).
import { Writable } from "node:stream";
import { type JobEngine, migrateEngine } from "@erp4/jobs";
import {
  createAudit,
  createDatabase,
  createLogger,
  createS3Storage,
  type Database,
  type HttpServer,
  runInContext,
  type S3Storage,
} from "@erp4/platform";
import { createTestDatabase, migrateDatabase, type TestDatabase, testServices, uniqueBucketName } from "@erp4/testkit";
import { waitUntil } from "@erp4/testkit/jobs";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createApiApp } from "../../host/http/api-app.ts";
import { assembleHost, type Host } from "../../host/index.ts";
import type { JobsService } from "../../host/jobs/jobs-service.ts";
import { syncGradeLadders, syncProducts } from "../../host/process.ts";
import { systemStatusProbe } from "../../host/system-status.ts";

const HOST = { host: "127.0.0.1:5401" };
let testDb: TestDatabase;
let database: Database;
let storage: S3Storage;
let host: Host;
let engine: JobEngine;
let app: HttpServer;
let jobs: JobsService;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await migrateDatabase(testDb.url);
  await migrateEngine(testDb.url);
  const { s3 } = testServices();
  storage = createS3Storage({ ...s3, forcePathStyle: true, bucket: uniqueBucketName() });
  await storage.ensureBucket();
  database = createDatabase({ url: testDb.url, poolMax: 10 });
  const logger = createLogger({ level: "error", destination: new Writable({ write: (_c, _e, done) => done() }) });
  const audit = createAudit();
  host = assembleHost({
    platform: { database, storage, audit, logger },
    settings: { jobs: { compute_threads: 1 }, items: { import_max_bytes: 1024 * 1024 } },
    engine: { databaseUrl: testDb.url, computeThreads: 1, applicationName: "erp4-test", queuePollingMs: 50 },
  });
  engine = host.engine;
  await engine.launchWorker();
  await syncProducts(host, { database, logger } as Parameters<typeof syncProducts>[1]);
  await syncGradeLadders(host, { database, logger } as Parameters<typeof syncGradeLadders>[1], { regrade: true });
  jobs = host.assembled.services.get("jobs") as JobsService;
  app = await createApiApp({
    logger,
    errors: host.assembled.registry.errors,
    routes: host.assembled.routes.map((r) => r.value),
    status: systemStatusProbe({ database, storage, jobs: engine, logger }),
  });
});

afterAll(async () => {
  await app?.close();
  await engine?.shutdown();
  storage?.close();
  await database?.close();
  await testDb?.drop();
});

const get = (url: string) => app.inject({ method: "GET", url, headers: HOST });

async function submit(params: unknown) {
  return runInContext({ request_id: "it-request", source: "CLI", game_id: "example" }, () =>
    database.transaction((tx) =>
      jobs.admit(tx, { game_id: "example", type: "notes.tally", params, source: "CLI", request_id: "it-request" }),
    ),
  );
}

async function finished(jobId: string) {
  let job: Awaited<ReturnType<JobsService["readJob"]>>;
  await waitUntil(async () => {
    job = await database.transaction((tx) => jobs.readJob(tx, jobId));
    return job !== undefined && ["SUCCEEDED", "FAILED", "CANCELED"].includes(job.state);
  });
  // biome-ignore lint/style/noNonNullAssertion: assigned by the wait above
  return job!;
}

test("the example's fixture Job runs end to end through the engine", async () => {
  const { job } = await submit({ scores: [1, 2, 3] });
  const done = await finished(job.id);
  expect(done).toMatchObject({
    state: "SUCCEEDED",
    type: "notes.tally",
    result: { total: 6, summary: "3 个分数，合计 6" },
  });
});

test("ctx.fail ends the Job with the game's declared code", async () => {
  const { job } = await submit({ scores: Array.from({ length: 11 }, () => 1000) });
  const done = await finished(job.id);
  expect(done.state).toBe("FAILED");
  expect(done.failure).toMatchObject({ code: "EXAMPLE_SCORES_TOO_HIGH", title: "分数合计超过上限", retryable: false });
});

test("validation is the engine's: bad parameters are VALIDATION_FAILED with pointers under /params", () => {
  expect(() =>
    jobs.validate({ type: "notes.tally", params: { scores: [] }, source: "CLI", game_id: "example", request_id: "r" }),
  ).toThrow(expect.objectContaining({ code: "VALIDATION_FAILED" }));
});

test("G2 shows the synced example product and G3 its Job type", async () => {
  const products = (await get("/api/games/example/products")).json();
  expect(products).toMatchObject({ total: 1, items: [{ id: "note", title: "便签", deactivated_at: null }] });
  expect(products.items[0].attributes.map((a: { name: string; type: string }) => `${a.name}:${a.type}`)).toEqual([
    "title:STRING",
    "lines:INTEGER",
    "mood:ENUM",
    "weight:DECIMAL",
    "pinned:BOOLEAN",
    "tags:LIST",
  ]);
  const types = (await get("/api/games/example/job-types")).json();
  expect(types).toMatchObject({
    total: 1,
    items: [
      {
        type: "notes.tally",
        origin: "GAME",
        kind: "PLAIN",
        execution: "LEAF",
        queue: "jobs.default",
        timeout_ms: 60000,
        error_codes: ["EXAMPLE_SCORES_TOO_HIGH"],
        params_schema: { $schema: "https://json-schema.org/draft/2020-12/schema", required: ["scores"] },
      },
    ],
  });
});

test("the items routes run on the assembled host: a ladder row per product, an empty search", async () => {
  const ladder = await get("/api/games/example/grade-ladders/note");
  expect(ladder.statusCode).toBe(200);
  expect(ladder.headers.etag).toBeTruthy();
  expect(ladder.json()).toMatchObject({ product_id: "note", source: "NONE", grades: [], code_default: null });
  const search = await app.inject({
    method: "POST",
    url: "/api/games/example/items:search",
    headers: { host: "127.0.0.1:5401", "x-client": "CLI" },
    payload: { product_id: "note", conditions: [{ attribute: "lines", op: "RANGE", value: { min: 1 } }] },
  });
  expect(search.statusCode).toBe(200);
  expect(search.json()).toEqual({ items: [], total: 0, page: 1, page_size: 50 });
});

test("Y1 reports database with the migration version, object storage and the worker heartbeat as UP", async () => {
  const response = await get("/api/system-status");
  expect(response.statusCode).toBe(200);
  expect(response.json()).toMatchObject({
    database: { status: "UP", migration_version: "0004_items_fillfactor" },
    object_storage: { status: "UP" },
    worker: { status: "UP" },
    play_gateway: { status: "DISABLED", address: null },
    config_issues: [],
  });
});
