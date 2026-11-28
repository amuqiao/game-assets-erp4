// Transactions racing on the same tree without a worker: every writer locks in tree order (root → … → node, then the
// attempt rows), so a failure and a cancel arriving together never dead-lock; spending recorded twice under the same
// key counts once.
import { connOf } from "@erp4/platform/connection";
import { createTestDatabase, type TestDatabase } from "@erp4/testkit";
import {
  applyJobsSchema,
  asClient,
  createFixtureEngine,
  type EngineParts,
  fixtureErrorRegistry,
  readJob,
  submit,
  waitUntil,
} from "@erp4/testkit/jobs";
import { sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";
import { failSubtree } from "../../src/application/tree.ts";
import { failureOf } from "../../src/domain/failure.ts";
import { migrateEngine } from "../../src/engine.ts";
import * as store from "../../src/infrastructure/store.ts";

let testDb: TestDatabase;
let parts: EngineParts;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await applyJobsSchema(testDb.url);
  await migrateEngine(testDb.url);
  parts = createFixtureEngine({ databaseUrl: testDb.url });
  await parts.engine.connect();
});

afterAll(async () => {
  await parts.engine.shutdown();
  await parts.probe.close();
  await parts.database.close();
  await testDb.drop();
});

const attemptOf = async (jobId: string) =>
  (await parts.database.transaction((tx) => parts.engine.readAttempts(tx, jobId)))[0] as { id: string };

test("a COST_UNKNOWN failure racing a cancel does not dead-lock: both lock the tree before the attempt row", async () => {
  const { job } = await submit(parts.engine, parts.database, "fixture.gate", { gate: "never-race" });
  const attempt = await attemptOf(job.id);
  const failure = failureOf(fixtureErrorRegistry(), { code: "COST_UNKNOWN" });

  // A third session holds the root, so the cancel queues first and the failure second behind the same row lock. A
  // fourth watches (pg_stat_activity is a snapshot per transaction, so not from the holder's).
  const holder = new pg.Client({ connectionString: testDb.url });
  const monitor = new pg.Client({ connectionString: testDb.url });
  await Promise.all([holder.connect(), monitor.connect()]);
  const waiting = async () =>
    (
      await monitor.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
      )
    ).rows[0]?.n ?? 0;
  try {
    await holder.query("BEGIN");
    await holder.query("SELECT id FROM jobs.jobs WHERE id = $1 FOR UPDATE", [job.id]);
    const cancel = asClient(() => parts.engine.cancel(job.id));
    await waitUntil(async () => (await waiting()) === 1, 10_000, "cancel waits for the root");
    const fail = parts.database.transaction((tx) => failSubtree(tx, job.id, 1, failure, new Date(), attempt.id));
    await waitUntil(async () => (await waiting()) === 2, 10_000, "failure waits too");
    await holder.query("COMMIT");
    const settled = await Promise.allSettled([cancel, fail]);
    // A dead-lock shows as 40P01 (drizzle wraps the driver error in `cause`).
    const outcome = (s: PromiseSettledResult<unknown>) =>
      s.status === "fulfilled" ? "ok" : String((s.reason as { cause?: { code?: string } }).cause?.code ?? s.reason);
    expect(settled.map(outcome)).toEqual(["ok", "ok"]);
  } finally {
    await Promise.all([holder.end(), monitor.end()]);
  }
  // The cancel won the root: the failure found the attempt ended, yet the unknown spending is still marked.
  expect(await readJob(parts.engine, parts.database, job.id)).toMatchObject({
    state: "CANCELED",
    cost: { status: "PENDING" },
  });
});

test("spending recorded again under the same key (a re-run leaf step) counts once", async () => {
  const { job } = await submit(parts.engine, parts.database, "fixture.ok", { value: 1 });
  const attempt = await attemptOf(job.id);
  const add = (key: string, usd: number) =>
    parts.database.transaction((tx) => store.addAttemptCost(tx, attempt.id, key, { USD: usd }));
  expect(await add("1:1", 500)).toBe(true);
  expect(await add("1:1", 500)).toBe(false);
  expect(await add("1:2", 200)).toBe(true);
  const cost = await parts.database.transaction(async (tx) => {
    const result = await connOf(tx).db.execute<{ cost: unknown }>(
      sql`SELECT cost FROM jobs.attempts WHERE id = ${attempt.id}`,
    );
    return result.rows[0]?.cost;
  });
  expect(cost).toEqual({ status: "CONFIRMED", micros: { USD: 700 } });
});
