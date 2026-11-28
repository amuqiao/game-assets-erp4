// The minute task (ADR-0014 §7): reconciliation in both directions, the worker heartbeat, injected scanners and the
// single DBOS schedule; and a waiting parent woken by the coarse re-check when a notification is lost.
import { DBOSClient } from "@dbos-inc/dbos-sdk";
import type { Tx } from "@erp4/platform";
import { connOf } from "@erp4/platform/connection";
import { createTestDatabase, type TestDatabase } from "@erp4/testkit";
import {
  applyJobsSchema,
  createFixtureEngine,
  type EngineParts,
  readJob,
  submit,
  waitForJob,
  waitUntil,
} from "@erp4/testkit/jobs";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, test } from "vitest";

let testDb: TestDatabase;
let parts: EngineParts;
let client: DBOSClient;
const scanned: string[] = [];

beforeAll(async () => {
  testDb = await createTestDatabase();
  await applyJobsSchema(testDb.url);
  parts = createFixtureEngine({
    databaseUrl: testDb.url,
    engine: {
      recheckMs: 300,
      scanners: [
        {
          name: "broken",
          scan: async () => {
            scanned.push("broken");
            throw new Error("scanner failed");
          },
        },
        {
          name: "schedules",
          scan: async (tx: Tx) => {
            await connOf(tx).db.execute(sql`SELECT 1`);
            scanned.push("schedules");
          },
        },
      ],
    },
  });
  await parts.engine.launchWorker();
  client = await DBOSClient.create({ systemDatabaseUrl: testDb.url, systemDatabaseSchemaName: "dbos" });
});

afterAll(async () => {
  await client.destroy();
  await parts.engine.shutdown();
  await parts.probe.close();
  await parts.database.close();
  await testDb.drop();
});

const run = (type: string, params: unknown) => submit(parts.engine, parts.database, type, params).then((a) => a.job.id);
const attemptId = async (jobId: string) =>
  (await parts.database.transaction((tx) => parts.engine.readAttempts(tx, jobId))).at(-1)?.id as string;
const exec = (query: ReturnType<typeof sql>) => parts.database.transaction((tx) => connOf(tx).db.execute(query));

/** Runs the minute task; the broken scanner makes it reject after every part ran. */
async function maintenance() {
  scanned.length = 0;
  try {
    return await parts.engine.runMaintenance();
  } catch (error) {
    expect(error).toBeInstanceOf(AggregateError);
    expect(scanned).toEqual(["broken", "schedules"]);
    return undefined;
  }
}

test("DBOS ended a workflow while the copy still runs: reconciliation fails the attempt with JOB_LOST", async () => {
  const id = await run("fixture.gate", { gate: "never-lost" });
  await waitForJob(parts.engine, parts.database, id, "RUNNING");
  const workflow = await attemptId(id);
  // A cancel the engine never made (e.g. by an operator): DBOS shows CANCELLED, the copy RUNNING.
  await client.cancelWorkflow(workflow);
  await waitUntil(() => !parts.engine.inFlight().includes(workflow), 15_000, "workflow stopped");
  expect((await readJob(parts.engine, parts.database, id)).state).toBe("RUNNING");
  await maintenance();
  expect(await readJob(parts.engine, parts.database, id)).toMatchObject({
    state: "FAILED",
    failure: { code: "JOB_LOST", retryable: true },
  });
});

test("the copy ended but DBOS still runs the workflow: reconciliation cancels it (the cancel's crash window)", async () => {
  const id = await run("fixture.gate", { gate: "never-orphan" });
  await waitForJob(parts.engine, parts.database, id, "RUNNING");
  const workflow = await attemptId(id);
  // As if the worker died between committing a cancel and calling DBOS.
  await exec(sql`UPDATE jobs.attempts SET state = 'CANCELED', finished_at = now() WHERE id = ${workflow}`);
  await exec(sql`UPDATE jobs.jobs SET state = 'CANCELED', finished_at = now() WHERE id = ${id}`);
  await maintenance();
  expect((await client.getWorkflow(workflow))?.status).toBe("CANCELLED");
  await waitUntil(() => !parts.engine.inFlight().includes(workflow), 15_000, "workflow stopped");
  expect(await parts.probe.count(id, "gate-end")).toBe(0);
});

test("the heartbeat moves with every run; a failing scanner does not stop the next; one minute schedule", async () => {
  const beat = async () =>
    new Date(
      (await exec(sql`SELECT heartbeat_at FROM jobs.workers WHERE executor_id = 'erp4-worker'`)).rows[0]
        ?.heartbeat_at as string,
    );
  const before = await beat();
  expect(Number.isNaN(before.getTime())).toBe(false);
  await maintenance();
  expect((await beat()).getTime()).toBeGreaterThan(before.getTime());
  const schedule = await client.getSchedule("erp4.engine_minute");
  expect(schedule).toMatchObject({ workflowName: "erp4.engine_tick", schedule: "* * * * *", automaticBackfill: false });
});

test("a waiting parent re-checks the database when a notification is lost", async () => {
  const id = await submit(parts.engine, parts.database, "fixture.parent", {
    children: [{ key: "g", type: "fixture.gate", params: { gate: "never-recheck" }, required: true }],
  }).then((a) => a.job.id);
  let child: string | undefined;
  await waitUntil(async () => {
    child = (await exec(sql`SELECT id FROM jobs.jobs WHERE parent_job_id = ${id}`)).rows[0]?.id as string | undefined;
    return child !== undefined && (await parts.probe.count(child, "gate-start")) === 1;
  });
  // End the child with triggers off: no NOTIFY reaches the parent.
  await parts.database.transaction(async (tx) => {
    const { db } = connOf(tx);
    await db.execute(sql`SET LOCAL session_replication_role = replica`);
    await db.execute(sql`UPDATE jobs.attempts SET state = 'SUCCEEDED', finished_at = now() WHERE job_id = ${child}`);
    await db.execute(
      sql`UPDATE jobs.jobs SET state = 'SUCCEEDED', result = '{"value":1}', finished_at = now() WHERE id = ${child}`,
    );
  });
  await waitForJob(parts.engine, parts.database, id, "SUCCEEDED", 10_000);
  await parts.probe.openGate("never-recheck");
});
