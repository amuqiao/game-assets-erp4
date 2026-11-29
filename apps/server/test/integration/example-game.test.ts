// The example game on the assembled host (PostgreSQL + MinIO): the engine launched in this process, the start-up product
// sync, G2/G3 and Y1 over real data, and the example's plain Job submitted through the jobs service modules receive.
import { type Database, type HttpServer, runInContext } from "@erp4/platform";
import { waitUntil } from "@erp4/testkit/jobs";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { JobsService } from "../../host/jobs/jobs-service.ts";
import { HOST, type HostHarness, openHostHarness } from "./host-harness.ts";

let harness: HostHarness;
let database: Database;
let app: HttpServer;
let jobs: JobsService;

beforeAll(async () => {
  harness = await openHostHarness();
  ({ database, app } = harness);
  jobs = harness.host.assembled.services.get("jobs") as JobsService;
});

afterAll(async () => {
  await harness?.close();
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

test("validation is the engine's: bad parameters are VALIDATION_FAILED with pointers under /params", async () => {
  await expect(
    runInContext({ request_id: "r", source: "CLI", game_id: "example" }, () =>
      database.transaction((tx) =>
        jobs.validate(tx, {
          type: "notes.tally",
          params: { scores: [] },
          source: "CLI",
          game_id: "example",
          request_id: "r",
        }),
      ),
    ),
  ).rejects.toMatchObject({ code: "VALIDATION_FAILED", errors: [{ pointer: "/params/scores" }] });
});

test("G2 shows the synced example products and G3 its Job types", async () => {
  const products = (await get("/api/games/example/products")).json();
  expect(products).toMatchObject({
    total: 2,
    items: [
      { id: "note", title: "便签", deactivated_at: null },
      { id: "collection", title: "合集", deactivated_at: null },
    ],
  });
  expect(products.items[0].attributes.map((a: { name: string; type: string }) => `${a.name}:${a.type}`)).toEqual([
    "title:STRING",
    "lines:INTEGER",
    "mood:ENUM",
    "weight:DECIMAL",
    "pinned:BOOLEAN",
    "tags:LIST",
  ]);
  const types = (await get("/api/games/example/job-types")).json();
  expect(types.items.map((t: { type: string }) => t.type)).toEqual([
    "notes.tally",
    "notes.write",
    "notes.compose",
    "notes.collect",
    "notes.make",
    "notes.batch",
  ]);
  expect(types.total).toBe(6);
  expect(types.items[0]).toMatchObject({
    type: "notes.tally",
    origin: "GAME",
    kind: "PLAIN",
    execution: "LEAF",
    queue: "jobs.default",
    timeout_ms: 60000,
    error_codes: ["EXAMPLE_SCORES_TOO_HIGH"],
    params_schema: { $schema: "https://json-schema.org/draft/2020-12/schema", required: ["scores"] },
  });
});

test("the items routes run on the assembled host: a ladder row per product, an empty search", async () => {
  const ladder = await get("/api/games/example/grade-ladders/note");
  expect(ladder.statusCode).toBe(200);
  expect(ladder.headers.etag).toBeTruthy();
  expect(ladder.json()).toMatchObject({
    product_id: "note",
    source: "CODE",
    grades: [{ id: "long" }, { id: "bright" }],
  });
  const search = await app.inject({
    method: "POST",
    url: "/api/games/example/items:search",
    headers: { ...HOST, "x-client": "CLI" },
    payload: { product_id: "note", conditions: [{ attribute: "lines", op: "RANGE", value: { min: 1 } }] },
  });
  expect(search.statusCode).toBe(200);
  expect(search.json()).toEqual({ items: [], total: 0, page: 1, page_size: 50 });
});

test("Y1 reports database with the migration version, object storage and the worker heartbeat as UP", async () => {
  const response = await get("/api/system-status");
  expect(response.statusCode).toBe(200);
  expect(response.json()).toMatchObject({
    database: { status: "UP", migration_version: "0007_albums_cells_deferrable" },
    object_storage: { status: "UP" },
    worker: { status: "UP" },
    play_gateway: { status: "DISABLED", address: null },
    config_issues: [],
  });
});
