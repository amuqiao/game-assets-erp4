// The example game on the assembled host (PostgreSQL + MinIO): the engine launched in this process, the start-up product
// sync, G2/G3 and Y1 over real data, and the example's plain Job submitted through the jobs service modules receive.
import { readFileSync } from "node:fs";
import { exampleGame } from "@erp4/game-example/module";
import { type Database, type HttpServer, runInContext } from "@erp4/platform";
import { runJob } from "@erp4/sdk/testing";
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
      jobs.admit(tx, {
        game_id: "example",
        type: "example.notes_tally",
        params,
        source: "CLI",
        request_id: "it-request",
      }),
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
    type: "example.notes_tally",
    result: { total: 6, summary: "3 个分数，合计 6" },
  });
});

test("ctx.fail ends the Job with the game's declared code", async () => {
  const { job } = await submit({ scores: Array.from({ length: 11 }, () => 1000) });
  const done = await finished(job.id);
  expect(done.state).toBe("FAILED");
  expect(done.failure).toMatchObject({ code: "EXAMPLE_SCORES_TOO_HIGH", title: "分数合计超过上限", retryable: false });
});

// 夹具的回归测试（ADR-0027 §7）：同一个 Job、同样的参数，`runJob` 与真实引擎的结果一致——成功时是同一份结果，
// 失败时是同一个错误码。夹具与引擎有差异时，先在这里发现。
test("runJob and the real engine agree on the same Job and parameters", async () => {
  const ok = { scores: [1, 2, 3] };
  const engine = await finished((await submit(ok)).job.id);
  expect(engine.state).toBe("SUCCEEDED");
  const fixture = await runJob(exampleGame, "example.notes_tally", ok);
  expect(fixture.result).toEqual(engine.result);

  const tooHigh = { scores: Array.from({ length: 11 }, () => 1000) };
  const failed = await finished((await submit(tooHigh)).job.id);
  expect(failed.state).toBe("FAILED");
  await expect(runJob(exampleGame, "example.notes_tally", tooHigh)).rejects.toMatchObject({
    code: failed.failure?.code,
  });
});

test("validation is the engine's: bad parameters are VALIDATION_FAILED with pointers under /params", async () => {
  await expect(
    runInContext({ request_id: "r", source: "CLI", game_id: "example" }, () =>
      database.transaction((tx) =>
        jobs.validate(tx, {
          type: "example.notes_tally",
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
    total: 3,
    items: [
      { id: "note", title: "便签", pending: null },
      { id: "collection", title: "合集", pending: null },
      { id: "art", title: "画作", pending: null },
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
  // 游戏自己的类型按声明顺序排在前面，之后全是平台模块的类型（含 INTERNAL，G3 为手册与调用图全部列出）。
  const listed = types.items as { type: string; origin: string }[];
  const own = exampleGame.jobs.map((job) => job.type);
  expect(listed.slice(0, own.length).map((t) => t.type)).toEqual(own);
  expect(listed.slice(own.length).every((t) => t.origin === "PLATFORM")).toBe(true);
  expect(listed.map((t) => t.type)).toEqual(expect.arrayContaining(["images.generate", "albums.allocate"]));
  expect(new Set(listed.map((t) => t.type)).size).toBe(listed.length);
  expect(types.total).toBe(listed.length);
  expect(types.items.find((t: { type: string }) => t.type === "albums.allocate")).toMatchObject({
    origin: "PLATFORM",
    kind: "OBJECT_ACTION",
  });
  expect(types.items[0]).toMatchObject({
    type: "example.notes_tally",
    origin: "GAME",
    kind: "PLAIN",
    execution: "LEAF",
    queue: "jobs.default",
    timeout_ms: 60000,
    // The game's own codes, then what the platform's context may end any game type with (missing evidence).
    error_codes: ["EXAMPLE_SCORES_TOO_HIGH", "EVIDENCE_EXPIRED"],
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

/** 迁移日志里最后一条迁移（新增迁移不必改本测试）。 */
const LATEST_MIGRATION = (
  JSON.parse(readFileSync(new URL("../../../../migrations/sql/meta/_journal.json", import.meta.url), "utf8")) as {
    entries: { tag: string }[];
  }
).entries.at(-1)?.tag;

test("Y1 reports database with the migration version, object storage and the worker heartbeat as UP", async () => {
  const response = await get("/api/system-status");
  expect(response.statusCode).toBe(200);
  expect(response.json()).toMatchObject({
    database: { status: "UP", migration_version: LATEST_MIGRATION },
    object_storage: { status: "UP" },
    worker: { status: "UP" },
    play_gateway: { status: "DISABLED", address: null },
  });
});

test("albums: the example's exporter refuses with every problem located to its cell (real host)", async () => {
  const post = (url: string, payload: object, headers: Record<string, string> = {}) =>
    app.inject({ method: "POST", url, headers: { ...HOST, "x-client": "CLI", ...headers }, payload });
  const written = (
    await post("/api/games/example/jobs", {
      type: "example.notes_write",
      params: { title: "周报", lines: 3, count: 2 },
    })
  ).json();
  const note = await finished(written.id);
  expect(note.state).toBe("SUCCEEDED");
  const noteIds = (note.result as { items: { item_id: string }[] }).items.map((i) => i.item_id);
  const created = await post("/api/games/example/albums", {
    name: "便签册",
    exporter: "zip",
    slots: [{ name: "周一", requirements: [{ product_id: "note", count: 2 }] }],
  });
  expect(created.statusCode).toBe(201);
  const albumId = created.json().id as string;
  const cells = (await get(`/api/games/example/albums/${albumId}/cells`)).json().cells as { id: string }[];
  const set = await post(`/api/games/example/albums/${albumId}:set-cells`, {
    changes: cells.map((c, i) => ({ cell_id: c.id, expected_item_id: null, item_id: noteIds[i] })),
  });
  expect(set.statusCode).toBe(200);
  const etag = (await get(`/api/games/example/albums/${albumId}`)).headers.etag as string;
  expect((await post(`/api/games/example/albums/${albumId}:publish`, {}, { "if-match": etag })).statusCode).toBe(200);
  const exported = await post(`/api/games/example/albums/${albumId}:export`, { format: "example.pinned" });
  expect(exported.statusCode).toBe(202);
  const done = await finished(exported.json().id);
  expect(done.state).toBe("FAILED");
  expect(done.failure).toMatchObject({ code: "ALBUM_EXPORT_REJECTED", retryable: false });
  expect(done.failure?.problems).toEqual(
    cells.map((c) => ({
      slot_index: 0,
      cell_id: c.id,
      code: "NOTE_NOT_PINNED",
      message: "第 1 册位「周一」的便签「周报」没有置顶",
    })),
  );
  // J2 shows the same problems.
  const read = (await get(`/api/games/example/jobs/${done.id}`)).json();
  expect(read.failure.problems).toHaveLength(2);
});
