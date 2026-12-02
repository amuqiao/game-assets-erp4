// Dequeue order (ADR-0015 §3): DBOS 5.7 dequeues every queue by `priority` ascending, then by enqueue time. A Job's
// priority (1-9, smaller first) is the major key; within a level the children of the orchestration that started first
// go first. Queued behind a partition that is held, then released, so the order is decided by the queue alone.
import { createTestDatabase, type TestDatabase } from "@erp4/testkit";
import {
  applyJobsSchema,
  createFixtureEngine,
  type EngineParts,
  submit,
  waitForJob,
  waitUntil,
} from "@erp4/testkit/jobs";
import { afterAll, beforeAll, expect, test } from "vitest";
import { migrateEngine } from "../../src/engine.ts";

let testDb: TestDatabase;
let parts: EngineParts;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await applyJobsSchema(testDb.url);
  await migrateEngine(testDb.url);
  parts = createFixtureEngine({ databaseUrl: testDb.url });
  await parts.storage.ensureBucket();
  await parts.engine.launchWorker();
});

afterAll(async () => {
  await parts.engine.shutdown();
  await parts.probe.close();
  await parts.database.close();
  parts.storage.close();
  await testDb.drop();
});

/** Values of the partitioned leaves in the order they started running. */
async function startOrder(key: string): Promise<number[]> {
  const events = await parts.probe.events();
  return events
    .map((e) => e.kind.match(new RegExp(`^partition:${key}:(\\d+)$`))?.[1])
    .filter((v): v is string => v !== undefined)
    .map(Number);
}

const leaf = (key: string, value: number, priority: number, gate?: string) =>
  submit(
    parts.engine,
    parts.database,
    "fixture.partitioned",
    { key, value, ...(gate === undefined ? {} : { gate }) },
    { priority },
  );

test("a smaller priority number is dequeued first; the same priority keeps the enqueue order", async () => {
  // The blocker holds the partition while the others queue up behind it.
  const blocker = await leaf("prio", 0, 5, "prio-block");
  await waitUntil(async () => (await startOrder("prio")).length === 1, 30_000, "the blocker is running");
  const ids = [
    await leaf("prio", 1, 5),
    await leaf("prio", 2, 9),
    await leaf("prio", 3, 1),
    await leaf("prio", 4, 5),
    await leaf("prio", 5, 2),
  ];
  await parts.probe.openGate("prio-block");
  for (const { job } of [blocker, ...ids]) await waitForJob(parts.engine, parts.database, job.id, "SUCCEEDED");
  expect(await startOrder("prio")).toEqual([0, 3, 5, 1, 4, 2]);
});

test("children of the orchestration that started first go first, whatever order they were enqueued in", async () => {
  const blocker = await leaf("seq", 0, 5, "seq-block");
  await waitUntil(async () => (await startOrder("seq")).length === 1, 30_000, "the blocker is running");
  // A starts first and enqueues `first`; B starts later and enqueues its `first`; only then does A enqueue `second`, so
  // by enqueue time A.second comes after B.first, by the start order of the orchestrations it comes before.
  const a = await submit(parts.engine, parts.database, "fixture.staged", {
    key: "seq",
    first: 1,
    second: 2,
    gate: "seq-a",
  });
  await waitUntil(async () => (await queued("seq")) === 1, 30_000, "A.first queued");
  const b = await submit(parts.engine, parts.database, "fixture.staged", {
    key: "seq",
    first: 3,
    second: 4,
    gate: "seq-b",
  });
  await waitUntil(async () => (await queued("seq")) === 2, 30_000, "B.first queued");
  await parts.probe.openGate("seq-a");
  await waitUntil(async () => (await queued("seq")) === 3, 30_000, "A.second queued");
  await parts.probe.openGate("seq-b");
  await waitUntil(async () => (await queued("seq")) === 4, 30_000, "B.second queued");
  await parts.probe.openGate("seq-block");
  for (const { job } of [blocker, a, b]) await waitForJob(parts.engine, parts.database, job.id, "SUCCEEDED");
  expect(await startOrder("seq")).toEqual([0, 1, 2, 3, 4]);
});

/** Children (not the blocker) of the partition waiting in DBOS's queue. */
async function queued(key: string): Promise<number> {
  const { rows } = await parts.database.pool.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM dbos.workflow_status
     WHERE status = 'ENQUEUED' AND queue_name = 'fixture.partitioned' AND queue_partition_key = $1`,
    [key],
  );
  return rows[0]?.n ?? 0;
}
