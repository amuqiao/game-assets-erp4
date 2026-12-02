// Deadlines count from when an attempt starts running (ADR-0015 §6): queueing is not charged to a type's own
// `timeout_ms`, the parent's deadline is an absolute cap written into the child's attempt row at submission, and the
// deadline is decided once. All of it on the test clock (ADR-0015 §9): time moves by `advance`, nothing sleeps.
import { connOf } from "@erp4/platform/connection";
import { createTestDatabase, type TestDatabase } from "@erp4/testkit";
import {
  applyJobsSchema,
  createFixtureEngine,
  type EngineParts,
  submit,
  waitForJob,
  waitUntil,
} from "@erp4/testkit/jobs";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, test } from "vitest";
import { migrateEngine } from "../../src/engine.ts";

let testDb: TestDatabase;
let parts: EngineParts;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await applyJobsSchema(testDb.url);
  await migrateEngine(testDb.url);
  parts = createFixtureEngine({ databaseUrl: testDb.url });
  // Connected only: admitted Jobs stay queued until the test launches the worker.
  await parts.engine.connect();
});

afterAll(async () => {
  await parts.engine.shutdown();
  await parts.probe.close();
  await parts.database.close();
  await testDb.drop();
});

type AttemptRow = {
  readonly state: string;
  readonly started_at: Date | null;
  readonly deadline: Date | null;
  readonly deadline_cap: Date | null;
};

/** The attempts of a Job as stored (the cap is an engine column, not part of the API view). */
const attemptsOf = (id: string): Promise<AttemptRow[]> =>
  parts.database.transaction(async (tx) => {
    const result = await connOf(tx).db.execute<{ [K in keyof AttemptRow]: string | null }>(
      sql`SELECT state, started_at, deadline, deadline_cap FROM jobs.attempts WHERE job_id = ${id} ORDER BY attempt`,
    );
    const date = (value: string | Date | null) => (value === null ? null : new Date(value));
    return result.rows.map((row) => ({
      state: row.state as string,
      started_at: date(row.started_at),
      deadline: date(row.deadline),
      deadline_cap: date(row.deadline_cap),
    }));
  });
const wait = (id: string, until: Parameters<typeof waitForJob>[3]) =>
  waitForJob(parts.engine, parts.database, id, until);

test("time spent queued is not charged: the deadline is set at the start, an hour after admission", async () => {
  const { job } = await submit(parts.engine, parts.database, "fixture.gate_timeout", { gate: "queued-1" });
  expect((await attemptsOf(job.id))[0]).toMatchObject({ state: "QUEUED", deadline: null });
  // It waits in the queue for an hour of the engine's time (30 s is the type's whole budget).
  parts.clock.advance(60 * 60_000);
  await parts.engine.launchWorker();
  await waitUntil(async () => (await parts.probe.count(job.id, "gate-start")) === 1, 30_000, "the Job started");
  const [started] = await attemptsOf(job.id);
  if (started?.started_at == null) throw new Error("the attempt has no start time");
  expect(started.deadline?.getTime()).toBe(started.started_at.getTime() + 30_000);
  // Still running, not timed out: it only runs out 30 s after the start.
  await parts.probe.openGate("queued-1");
  expect(await wait(job.id, "SUCCEEDED")).toMatchObject({ state: "SUCCEEDED" });
  // The deadline is decided once: the finished attempt keeps it.
  expect((await attemptsOf(job.id))[0]?.deadline).toEqual(started.deadline);
});

test("a child's attempt carries the parent's deadline as its cap, and its own starts counting when it starts", async () => {
  const { job } = await submit(parts.engine, parts.database, "fixture.deadline_parent", {
    children: [{ key: "slow", type: "fixture.gate_timeout", params: { gate: "cap-1" }, required: true }],
  });
  const slow = await waitChild(job.id, "slow");
  await waitUntil(async () => (await parts.probe.count(slow, "gate-start")) === 1, 30_000, "the child started");
  const [parentAttempt] = await attemptsOf(job.id);
  const [childAttempt] = await attemptsOf(slow);
  expect(childAttempt?.deadline_cap).toEqual(parentAttempt?.deadline);
  // Both have the same 30 s budget and the child started a moment later, so the cap is the earlier bound.
  expect(childAttempt?.deadline).toEqual(parentAttempt?.deadline);
  parts.clock.advance(31_000);
  expect(await wait(job.id, "FAILED")).toMatchObject({ failure: { code: "JOB_TIMEOUT", retryable: true } });
});

async function waitChild(parentId: string, callKey: string): Promise<string> {
  let id: string | undefined;
  await waitUntil(
    async () => {
      id = await parts.database.transaction(async (tx) => {
        const result = await connOf(tx).db.execute<{ id: string }>(
          sql`SELECT id FROM jobs.jobs WHERE parent_job_id = ${parentId} AND call_key = ${callKey}`,
        );
        return result.rows[0]?.id;
      });
      return id !== undefined;
    },
    30_000,
    `child ${callKey}`,
  );
  return id as string;
}
