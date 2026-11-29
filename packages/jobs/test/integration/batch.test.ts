// Batch retry and cancel (J8 / J9; ADR-0009 §4, ADR-0015 §6) on PostgreSQL and DBOS, without a worker: one
// transaction, one savepoint per Job — a refused item leaves the others standing and writes nothing of its own; a Job
// of another game is not found; canceled workflows are handed back only for the items that held and canceled after the
// commit; two batches naming the same Jobs in opposite orders do not dead-lock (roots locked in id order first).
import { DBOSClient } from "@dbos-inc/dbos-sdk";
import { createTestDatabase, type TestDatabase } from "@erp4/testkit";
import {
  applyJobsSchema,
  asClient,
  createFixtureEngine,
  type EngineParts,
  fixtureErrorRegistry,
  readJob,
  submit,
} from "@erp4/testkit/jobs";
import { afterAll, beforeAll, expect, test } from "vitest";
import { failSubtree } from "../../src/application/tree.ts";
import { failureOf } from "../../src/domain/failure.ts";
import { migrateEngine } from "../../src/engine.ts";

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

const queued = async (gate: string, gameId = "example") =>
  (await submit(parts.engine, parts.database, "fixture.gate", { gate }, { game_id: gameId })).job.id;

const attemptOf = async (jobId: string) =>
  (await parts.database.transaction((tx) => parts.engine.readAttempts(tx, jobId))).at(-1) as {
    id: string;
    attempt: number;
  };

/** A queued root failed with a retryable code, as an execution would leave it. */
async function failed(gate: string, gameId = "example"): Promise<string> {
  const id = await queued(gate, gameId);
  const failure = failureOf(fixtureErrorRegistry(), { code: "JOB_TIMEOUT" });
  await parts.database.transaction((tx) => failSubtree(tx, id, 1, failure, new Date(), null));
  return id;
}

const codeOf = (outcome: { ok: boolean; error?: unknown }) =>
  outcome.ok ? "ok" : (outcome.error as { code?: string }).code;

test("J8: each Job in its own savepoint; refusals, unknown ids and other games' Jobs fail alone", async () => {
  const a = await failed("batch-a");
  const b = await failed("batch-b");
  const running = await queued("batch-q");
  const foreign = await failed("batch-f", "lab");
  parts.audit.entries.length = 0;
  const outcomes = await asClient(() =>
    parts.database.transaction((tx) => parts.engine.retryEach(tx, [a, running, "nope", foreign, b], "example")),
  );
  expect(outcomes.map(codeOf)).toEqual(["ok", "JOB_NOT_RETRYABLE", "NOT_FOUND", "NOT_FOUND", "ok"]);
  expect(outcomes[0]).toEqual({ ok: true, value: a });
  for (const id of [a, b]) {
    expect(await readJob(parts.engine, parts.database, id)).toMatchObject({ state: "QUEUED", attempt: 2 });
    expect((await attemptOf(id)).attempt).toBe(2);
  }
  expect(await readJob(parts.engine, parts.database, foreign)).toMatchObject({ state: "FAILED", attempt: 1 });
  expect(parts.audit.entries.map((e) => [e.action, e.object.id])).toEqual([
    ["JOB_RETRY", a],
    ["JOB_RETRY", b],
  ]);
});

test("J9: canceled items hand back their workflows, canceled in DBOS only after the commit", async () => {
  const x = await queued("batch-x");
  const y = await queued("batch-y");
  const done = await queued("batch-done");
  await asClient(() => parts.engine.cancel(done));
  const [wx, wy] = [(await attemptOf(x)).id, (await attemptOf(y)).id];
  parts.audit.entries.length = 0;
  const { outcomes, workflows } = await asClient(() =>
    parts.database.transaction(async (tx) => {
      const result = await parts.engine.cancelEach(tx, [x, done, y], "example");
      // Inside the transaction nothing reached DBOS yet.
      expect((await client.getWorkflow(wx))?.status).toBe("ENQUEUED");
      return result;
    }),
  );
  expect(outcomes.map(codeOf)).toEqual(["ok", "JOB_ALREADY_FINISHED", "ok"]);
  expect([...workflows].sort()).toEqual([wx, wy].sort());
  await parts.engine.cancelWorkflows(workflows);
  for (const id of [x, y]) expect((await readJob(parts.engine, parts.database, id)).state).toBe("CANCELED");
  for (const workflow of [wx, wy]) expect((await client.getWorkflow(workflow))?.status).toBe("CANCELLED");
  expect(parts.audit.entries.map((e) => e.object.id)).toEqual([x, y]);
});

test("J9: a batch rolled back as a whole hands nothing on and changes nothing", async () => {
  const z = await queued("batch-z");
  const rolledBack = new Error("roll back");
  await expect(
    asClient(() =>
      parts.database.transaction(async (tx) => {
        await parts.engine.cancelEach(tx, [z], "example");
        throw rolledBack;
      }),
    ),
  ).rejects.toBe(rolledBack);
  expect((await readJob(parts.engine, parts.database, z)).state).toBe("QUEUED");
  expect((await client.getWorkflow((await attemptOf(z)).id))?.status).toBe("ENQUEUED");
});

test("two batches naming the same Jobs in opposite orders do not dead-lock", async () => {
  const ids = await Promise.all(["batch-o1", "batch-o2", "batch-o3"].map((gate) => queued(gate)));
  const cancel = (order: readonly string[]) =>
    asClient(() => parts.database.transaction((tx) => parts.engine.cancelEach(tx, order, "example")));
  const settled = await Promise.allSettled([cancel(ids), cancel([...ids].reverse())]);
  expect(settled.map((s) => s.status)).toEqual(["fulfilled", "fulfilled"]);
  // Whichever batch ran first canceled all three; the other found them finished.
  const codes = settled.flatMap((s) => (s.status === "fulfilled" ? s.value.outcomes.map(codeOf) : []));
  expect(codes.filter((c) => c === "ok")).toHaveLength(3);
  expect(codes.filter((c) => c === "JOB_ALREADY_FINISHED")).toHaveLength(3);
});
