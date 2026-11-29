// U1, U3 / U4 and the retention clean-up on PostgreSQL with the Job engine (ADR-0021): a request's records and the
// records its Job wrote while running share one request_id; platform records only under `scope = PLATFORM`; the filters
// and the order; the retention setting audited; the clean-up Job deleting only what expired, in batches, never
// platform records nor games without a setting.
import { randomUUID } from "node:crypto";
import { createJobEngine, DEFAULT_QUEUE, defineJob, JOBS_ERRORS, type JobEngine, migrateEngine } from "@erp4/jobs";
import { createErrorRegistry, createLogger, createS3Storage, PLATFORM_ERRORS, runInContext } from "@erp4/platform";
import { testServices, uniqueBucketName } from "@erp4/testkit";
import { waitForJob } from "@erp4/testkit/jobs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { z } from "zod";
import { AUDIT_ERRORS } from "../../contract/errors.ts";
import { AUDIT_RETENTION_JOB_TYPE } from "../../module.ts";
import { type AuditHarness, openAuditHarness, WRITE } from "./harness.ts";

// biome-ignore lint/suspicious/noExplicitAny: response bodies are read loosely; their shapes are the OpenAPI's.
type Json = Record<string, any>;

let h: AuditHarness;
let engine: JobEngine;
let storage: ReturnType<typeof createS3Storage>;

const TOUCH = "test.touch";

beforeAll(async () => {
  h = await openAuditHarness({ retentionBatchSize: 2 });
  await migrateEngine(h.testDb.url);
  storage = createS3Storage({ ...testServices().s3, forcePathStyle: true, bucket: uniqueBucketName() });
  engine = createJobEngine({
    database: h.database,
    databaseUrl: h.testDb.url,
    logger: createLogger({ level: "fatal" }),
    audit: h.audit,
    storage,
    applicationName: "erp4-audit-test",
    queuePollingMs: 50,
    computeThreads: 1,
  });
  // A leaf that writes an audited change while it runs: the record must carry the submitting request's id.
  const touch = defineJob({
    type: TOUCH,
    title: "改一下",
    description: "写一条操作记录",
    visibility: "PUBLIC",
    kind: "PLAIN",
    execution: "LEAF",
    params: z.strictObject({ id: z.string() }),
    result: z.strictObject({}),
    errors: [],
    queue: DEFAULT_QUEUE.name,
    execute: async (_ctx, params) => {
      await h.database.transaction((tx) =>
        h.audit.record(tx, {
          object: { kind: "ITEM", id: params.id, name: "件" },
          action: "ITEM_CREATE",
          after: { name: "件" },
        }),
      );
      return {};
    },
  });
  engine.register({ types: [touch, ...h.parts.jobs], queues: [DEFAULT_QUEUE], scanners: [] });
  engine.freeze(createErrorRegistry([...PLATFORM_ERRORS, ...JOBS_ERRORS, ...AUDIT_ERRORS]));
  await engine.launchWorker();
});

afterAll(async () => {
  await engine?.shutdown();
  storage?.close();
  await h?.close();
});

async function get(path: string): Promise<{ status: number; body: Json }> {
  const response = await fetch(`${h.base}${path}`);
  return { status: response.status, body: (await response.json()) as Json };
}

async function put(path: string, body: unknown, headers: Record<string, string> = WRITE) {
  const response = await fetch(`${h.base}${path}`, {
    method: "PUT",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as Json };
}

/** Admits a Job as the CLI would (the touch type) or as a system schedule would (the INTERNAL clean-up). */
async function submit(game: string, type: string, params: object, requestId: string) {
  const source = type === TOUCH ? "CLI" : "SCHEDULE";
  return runInContext({ request_id: requestId, source, game_id: game }, () =>
    h.database.transaction((tx) => engine.admit(tx, { game_id: game, type, params, source, request_id: requestId })),
  );
}

describe("U1", () => {
  test("a request and its Job's records share the request id: the Job's carry source JOB and the job id", async () => {
    const requestId = `req-${randomUUID()}`;
    const itemId = randomUUID();
    const admitted = await submit("g1", TOUCH, { id: itemId }, requestId);
    const jobId = admitted.job.id;
    await waitForJob(engine, h.database, jobId, "SUCCEEDED");
    const { status, body } = await get(`/api/games/g1/audit-records?request_id=${requestId}&sort=occurred_at`);
    expect(status).toBe(200);
    expect(body.total).toBe(2);
    expect(body.items.map((r: Json) => [r.action, r.source, r.job_id, r.request_id])).toEqual([
      ["JOB_SUBMIT", "CLI", null, requestId],
      ["ITEM_CREATE", "JOB", jobId, requestId],
    ]);
    expect(body.items[1].object).toEqual({ kind: "ITEM", id: itemId, name: "件" });
    expect(body.items[1].changes).toEqual([{ path: "/name", before: null, after: "件" }]);
    // The Job's own records by job id.
    const byJob = await get(`/api/games/g1/audit-records?job_id=${jobId}`);
    expect(byJob.body.items.map((r: Json) => r.action)).toEqual(["ITEM_CREATE"]);
    // A malformed job id matches nothing (no cast error).
    expect((await get("/api/games/g1/audit-records?job_id=not-a-uuid")).body.total).toBe(0);
  });

  test("platform records (no game) only under scope=PLATFORM, never in a game's scope", async () => {
    const requestId = `startup-${randomUUID()}`;
    await h.record(null, { kind: "PRODUCT", name: "平台的" }, { request_id: requestId, source: "STARTUP" });
    await h.record("g2", { name: "游戏的" }, { request_id: requestId });
    const platform = await get(`/api/games/g1/audit-records?scope=PLATFORM&request_id=${requestId}`);
    expect(platform.body.items.map((r: Json) => [r.object.name, r.source])).toEqual([["平台的", "STARTUP"]]);
    const game = await get(`/api/games/g2/audit-records?request_id=${requestId}`);
    expect(game.body.items.map((r: Json) => r.object.name)).toEqual(["游戏的"]);
    expect((await get(`/api/games/g1/audit-records?request_id=${requestId}`)).body.total).toBe(0);
  });

  test("filters by object, action, source and a half-open time range; ordered by occurred_at then id", async () => {
    const objectId = randomUUID();
    await h.record("g2", { id: objectId, action: "ITEM_CREATE", after: { n: 1 } });
    await h.record("g2", { id: objectId, action: "ITEM_DELETE", before: { n: 1 } }, { source: "WORKBENCH" });
    await h.record("g2", { id: objectId, kind: "ALBUM", action: "ALBUM_CREATE" });
    const all = await get(`/api/games/g2/audit-records?object_id=${objectId}`);
    expect(all.body.items.map((r: Json) => r.action)).toEqual(["ALBUM_CREATE", "ITEM_DELETE", "ITEM_CREATE"]);
    const asc = await get(`/api/games/g2/audit-records?object_id=${objectId}&sort=occurred_at`);
    expect(asc.body.items.map((r: Json) => r.action)).toEqual(["ITEM_CREATE", "ITEM_DELETE", "ALBUM_CREATE"]);
    const kinds = await get(`/api/games/g2/audit-records?object_id=${objectId}&object_kind=ITEM`);
    expect(kinds.body.total).toBe(2);
    const actions = await get(
      `/api/games/g2/audit-records?object_id=${objectId}&action=ITEM_DELETE&action=ALBUM_CREATE`,
    );
    expect(actions.body.total).toBe(2);
    const sources = await get(`/api/games/g2/audit-records?object_id=${objectId}&source=WORKBENCH`);
    expect(sources.body.items.map((r: Json) => r.action)).toEqual(["ITEM_DELETE"]);
    expect(sources.body.items[0].changes).toEqual([{ path: "/n", before: 1, after: null }]);
    const middle = asc.body.items[1].occurred_at as string;
    const from = await get(`/api/games/g2/audit-records?object_id=${objectId}&occurred_at_from=${middle}`);
    expect(from.body.total).toBeGreaterThanOrEqual(2);
    const to = await get(
      `/api/games/g2/audit-records?object_id=${objectId}&occurred_at_to=${asc.body.items[0].occurred_at}`,
    );
    expect(to.body.total).toBe(0);
    const paged = await get(`/api/games/g2/audit-records?object_id=${objectId}&page=2&page_size=2`);
    expect(paged.body).toMatchObject({ total: 3, page: 2, page_size: 2 });
    expect(paged.body.items).toHaveLength(1);
  });

  test("an unknown game is 404", async () => {
    expect((await get("/api/games/nope/audit-records")).status).toBe(404);
  });
});

describe("U3 / U4", () => {
  test("no row reads null (kept for ever); PUT replaces and is audited; null removes the row; out of range refused", async () => {
    expect((await get("/api/games/g2/audit-settings")).body).toEqual({ retention_days: null });
    expect((await put("/api/games/g2/audit-settings", { retention_days: 30 })).body).toEqual({ retention_days: 30 });
    expect((await get("/api/games/g2/audit-settings")).body).toEqual({ retention_days: 30 });
    expect((await put("/api/games/g2/audit-settings", { retention_days: null })).body).toEqual({
      retention_days: null,
    });
    const rows = await h.sql.query("SELECT 1 FROM audit.settings WHERE game_id = 'g2'");
    expect(rows.rowCount).toBe(0);
    const audited = await get("/api/games/g2/audit-records?action=AUDIT_SETTINGS_UPDATE&sort=occurred_at");
    expect(audited.body.items.map((r: Json) => r.changes)).toEqual([
      [{ path: "/retention_days", before: null, after: 30 }],
      [{ path: "/retention_days", before: 30, after: null }],
    ]);
    expect(audited.body.items[0].object).toEqual({ kind: "AUDIT_SETTINGS", id: "g2", name: "操作记录设置" });
    // Out of range is a schema violation: 400 INVALID_REQUEST with the field, nothing written.
    const low = await put("/api/games/g2/audit-settings", { retention_days: 6 });
    expect([low.status, low.body.code, low.body.errors?.[0]?.pointer]).toEqual([
      400,
      "INVALID_REQUEST",
      "/retention_days",
    ]);
    expect((await put("/api/games/g2/audit-settings", { retention_days: 3651 })).status).toBe(400);
    expect((await put("/api/games/g2/audit-settings", { retention_days: 30 }, {})).status).toBe(400);
    expect((await get("/api/games/g2/audit-settings")).body).toEqual({ retention_days: null });
  });
});

describe("retention clean-up", () => {
  test("deletes only the game's expired records, in batches; platform records and games without a setting stay", async () => {
    await h.sql.query("DELETE FROM audit.records");
    const old = { request_id: "old" };
    for (let i = 0; i < 5; i++) await h.record("g1", { name: `过期${i}` }, old);
    await h.record("g1", { name: "未过期" }, { request_id: "fresh" });
    await h.record("g2", { name: "另一个游戏" }, old);
    await h.record(null, { name: "平台" }, old);
    // Ten days back: past g1's seven-day retention; g2 keeps for ever.
    await h.sql.query("UPDATE audit.records SET created_at = now() - interval '10 days' WHERE request_id = 'old'");
    await put("/api/games/g1/audit-settings", { retention_days: 7 });

    const job = await submit("g1", AUDIT_RETENTION_JOB_TYPE, {}, `retention-${randomUUID()}`);
    const done = await waitForJob(engine, h.database, job.job.id, "SUCCEEDED");
    expect(done.result).toMatchObject({ retention_days: 7, deleted: 5 });

    const left = await h.sql.query<{ game_id: string | null; object_name: string }>(
      "SELECT game_id, object_name FROM audit.records WHERE request_id IN ('old', 'fresh') ORDER BY game_id NULLS LAST",
    );
    expect(left.rows.map((r) => [r.game_id, r.object_name])).toEqual([
      ["g1", "未过期"],
      ["g2", "另一个游戏"],
      [null, "平台"],
    ]);

    const none = await submit("g2", AUDIT_RETENTION_JOB_TYPE, {}, `retention-${randomUUID()}`);
    const kept = await waitForJob(engine, h.database, none.job.id, "SUCCEEDED");
    expect(kept.result).toMatchObject({ retention_days: null, cutoff: null, deleted: 0 });
    expect((await h.sql.query("SELECT 1 FROM audit.records WHERE game_id = 'g2'")).rowCount).toBeGreaterThan(0);
  });
});
