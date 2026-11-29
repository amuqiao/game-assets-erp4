// Admission without a worker (the api process's side): atomic with the business transaction, idempotent, validated,
// partition keys enforced; and the hand-written DDL matches the Drizzle tables.
import { DBOSClient } from "@dbos-inc/dbos-sdk";
import { AppError, runInContext } from "@erp4/platform";
import { connOf } from "@erp4/platform/connection";
import { createTestDatabase, type TestDatabase } from "@erp4/testkit";
import { applyJobsSchema, asClient, createFixtureEngine, type EngineParts, submit } from "@erp4/testkit/jobs";
import { sql } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, expect, test } from "vitest";
import { migrateEngine } from "../../src/engine.ts";
import { attempts, jobFiles, jobInputs, jobOutputs, jobs, workers } from "../../src/infrastructure/tables.ts";

let testDb: TestDatabase;
let parts: EngineParts;
let client: DBOSClient;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await applyJobsSchema(testDb.url);
  await migrateEngine(testDb.url);
  parts = createFixtureEngine({ databaseUrl: testDb.url });
  await parts.engine.connect();
  client = await DBOSClient.create({ systemDatabaseUrl: testDb.url, systemDatabaseSchemaName: "dbos" });
});

afterAll(async () => {
  await client.destroy();
  await parts.engine.shutdown();
  await parts.probe.close();
  await parts.database.close();
  await testDb.drop();
});

const count = async (table: string) =>
  parts.database.transaction(async (tx) => {
    const result = await connOf(tx).db.execute<{ n: number }>(sql.raw(`SELECT count(*)::int AS n FROM ${table}`));
    return result.rows[0]?.n ?? 0;
  });

test("admission and enqueue commit together: a rolled-back admission leaves no Job and no workflow", async () => {
  let attemptId = "";
  await expect(
    runInContext({ request_id: "r1", source: "CLI" }, () =>
      parts.database.transaction(async (tx) => {
        const { job } = await parts.engine.admit(tx, {
          game_id: "example",
          type: "fixture.ok",
          params: { value: 1 },
          source: "CLI",
          request_id: "r1",
        });
        const [attempt] = await parts.engine.readAttempts(tx, job.id);
        attemptId = attempt?.id ?? "";
        throw new Error("the business write failed");
      }),
    ),
  ).rejects.toThrow("the business write failed");
  expect(attemptId).not.toBe("");
  expect(await count("jobs.jobs")).toBe(0);
  expect(await client.getWorkflow(attemptId)).toBeUndefined();
});

test("a committed admission writes the Job, its first attempt, inputs and the workflow with id = attempt id", async () => {
  const { job, replayed } = await submit(
    parts.engine,
    parts.database,
    "fixture.ok",
    { value: 2 },
    {
      inputs: [{ role: "lead", ref_kind: "ITEM", ref_id: "item-1" }],
      basis: { preference: "best" },
      target: { kind: "ALBUM", id: "album-1", action: "allocate" },
    },
  );
  expect(replayed).toBe(false);
  const view = await parts.database.transaction((tx) => parts.engine.readJob(tx, job.id));
  expect(view).toMatchObject({
    state: "QUEUED",
    attempt: 1,
    source: "CLI",
    root_job_id: job.id,
    inputs: [{ role: "lead", ref_kind: "ITEM", ref_id: "item-1" }],
    target: { kind: "ALBUM", id: "album-1", action: "allocate" },
    basis: { preference: "best", fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/) },
  });
  const [attempt] = await parts.database.transaction((tx) => parts.engine.readAttempts(tx, job.id));
  const workflow = await client.getWorkflow(attempt?.id as string);
  expect(workflow).toMatchObject({ workflowName: "erp4.job_attempt", status: "ENQUEUED", queueName: "fixture.leaves" });
  expect(parts.audit.entries.at(-1)).toMatchObject({ action: "JOB_SUBMIT", object: { kind: "JOB", id: job.id } });
});

test("the same key with the same parameters replays the Job; with other parameters it is a 409 code", async () => {
  const first = await submit(parts.engine, parts.database, "fixture.ok", { value: 3 }, { idempotency_key: "k-1" });
  const again = await submit(parts.engine, parts.database, "fixture.ok", { value: 3 }, { idempotency_key: "k-1" });
  expect(again).toMatchObject({ replayed: true, job: { id: first.job.id } });
  await expect(
    submit(parts.engine, parts.database, "fixture.ok", { value: 4 }, { idempotency_key: "k-1" }),
  ).rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_CONFLICT" });
  // The platform scope (no game) is one scope of its own.
  const platform = await submit(
    parts.engine,
    parts.database,
    "fixture.ok",
    { value: 3 },
    { idempotency_key: "k-1", game_id: null },
  );
  expect(platform.job.id).not.toBe(first.job.id);
});

test("concurrent admissions with one key make one Job", async () => {
  const results = await Promise.all(
    [1, 2, 3, 4].map(() =>
      submit(parts.engine, parts.database, "fixture.ok", { value: 9 }, { idempotency_key: "k-race" }),
    ),
  );
  expect(new Set(results.map((r) => r.job.id)).size).toBe(1);
  expect(results.filter((r) => !r.replayed)).toHaveLength(1);
});

test("validation: unknown type, invalid parameters with pointers; validate writes nothing", async () => {
  const before = await count("jobs.jobs");
  const validate = (type: string, params: unknown) =>
    asClient(() =>
      parts.database.transaction((tx) =>
        parts.engine.validate(tx, {
          type,
          params,
          source: "CLI",
          game_id: null,
          request_id: "r",
          idempotency_key: "k",
        }),
      ),
    );
  await expect(validate("fixture.nope", {})).rejects.toMatchObject({ code: "JOB_TYPE_NOT_FOUND" });
  const error = await validate("fixture.ok", { value: "x", extra: 1 }).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe("VALIDATION_FAILED");
  expect((error as AppError).errors?.map((e) => e.pointer).sort()).toEqual(["/params/extra", "/params/value"]);
  await expect(validate("fixture.ok", { value: 5 })).resolves.toBeUndefined();
  expect(await count("jobs.jobs")).toBe(before);
  // The key was ignored: a real submission with it is a new Job, not a replay.
  const real = await submit(parts.engine, parts.database, "fixture.ok", { value: 5 }, { idempotency_key: "k" });
  expect(real.replayed).toBe(false);
});

test("a partitioned type without a partition key is refused at admission and nothing is written", async () => {
  const before = await count("jobs.jobs");
  await expect(submit(parts.engine, parts.database, "fixture.partitioned", { key: "", value: 1 })).rejects.toThrow(
    "no partition key",
  );
  expect(await count("jobs.jobs")).toBe(before);
  const ok = await submit(parts.engine, parts.database, "fixture.partitioned", { key: "album-1", value: 1 });
  const [attempt] = await parts.database.transaction((tx) => parts.engine.readAttempts(tx, ok.job.id));
  expect(await client.getWorkflow(attempt?.id as string)).toMatchObject({ queuePartitionKey: "album-1" });
});

test("the SQL schema has exactly the columns of the Drizzle tables", async () => {
  for (const table of [jobs, attempts, jobInputs, jobOutputs, jobFiles, workers]) {
    const config = getTableConfig(table);
    const rows = await parts.database.transaction(async (tx) => {
      const result = await connOf(tx).db.execute<{ column_name: string }>(
        sql`SELECT column_name FROM information_schema.columns WHERE table_schema = 'jobs' AND table_name = ${config.name}`,
      );
      return result.rows.map((r) => r.column_name).sort();
    });
    expect(rows, config.name).toEqual(config.columns.map((c) => c.name).sort());
  }
});
