// Worker crash and stop recovery over a whole tree (ADR-0015 §8): the worker is its own process, killed (SIGKILL) or
// asked to stop (SIGTERM) mid-compute and while the parent waits for children; a new worker takes the work over.
// Every Job must end SUCCEEDED with the results an uninterrupted run gives, none LOST, and only the interrupted leaf
// computes again (its finished siblings and the parent's finished steps are not redone).
import { connOf } from "@erp4/platform/connection";
import { createTestDatabase, type TestDatabase } from "@erp4/testkit";
import {
  applyJobsSchema,
  createFixtureEngine,
  type EngineParts,
  startWorkerProcess,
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
  await parts.storage.ensureBucket();
  await parts.engine.connect();
});

afterAll(async () => {
  await parts.engine.shutdown();
  await parts.probe.close();
  await parts.database.close();
  parts.storage.close();
  await testDb.drop();
});

const compute = (key: string, ms: number, value: number, hold?: string) => ({
  key,
  type: "fixture.compute",
  params: hold === undefined ? { ms, value } : { ms, value, hold },
  required: true,
});
const submitParent = async (children: readonly unknown[]) =>
  (await submit(parts.engine, parts.database, "fixture.parent", { children })).job.id;

type Row = {
  readonly id: string;
  readonly call_key: string | null;
  readonly state: string;
  readonly attempt: number;
  readonly result: unknown;
  readonly failure: unknown;
};

/** The root and its children, by call key (the root is "").  */
async function tree(rootId: string): Promise<Row[]> {
  return parts.database.transaction(async (tx) => {
    const { rows } = await connOf(tx).db.execute<Row>(
      sql`SELECT id, coalesce(call_key, '') AS call_key, state, current_attempt AS attempt, result, failure FROM jobs.jobs
          WHERE id = ${rootId} OR parent_job_id = ${rootId} ORDER BY call_key`,
    );
    return rows;
  });
}

/** What an uninterrupted run gives: state and result of every node by call key. */
const outcome = (rows: readonly Row[]) =>
  Object.fromEntries(rows.map((r) => [r.call_key, { state: r.state, attempt: r.attempt, result: r.result }]));

async function control(children: readonly unknown[]): Promise<ReturnType<typeof outcome>> {
  const worker = await startWorkerProcess(testDb.url, { storage: parts.storageOptions });
  try {
    const id = await submitParent(children);
    await waitForJob(parts.engine, parts.database, id, "SUCCEEDED", 60_000);
    return outcome(await tree(id));
  } finally {
    await worker.stop();
  }
}

async function expectRecovered(rootId: string, expected: ReturnType<typeof outcome>): Promise<void> {
  const rows = await tree(rootId);
  expect(rows.filter((r) => r.failure !== null)).toEqual([]);
  expect(outcome(rows)).toEqual(expected);
}

/** Starts the tree on worker one, waits until the slow leaf computes, ends worker one with `how`, recovers on two. */
async function interruptedCompute(how: "crash" | "stop"): Promise<void> {
  // slow 在 hold 门打开前一直算，只有打断才会结束；对照运行用已打开的门，结果相同。
  const hold = `recovery-slow-${how}`;
  await parts.probe.openGate(`${hold}-control`);
  const expected = await control([
    compute("a", 100, 1),
    compute("b", 100, 2),
    compute("slow", 100, 3, `${hold}-control`),
  ]);
  const children = [compute("a", 100, 1), compute("b", 100, 2), compute("slow", 100, 3, hold)];

  const first = await startWorkerProcess(testDb.url, { storage: parts.storageOptions });
  const rootId = await submitParent(children);
  const slowId = async () => (await tree(rootId)).find((r) => r.call_key === "slow")?.id;
  await waitUntil(
    async () => {
      const id = await slowId();
      return id !== undefined && (await parts.probe.count(id, "compute-start")) === 1;
    },
    30_000,
    "slow leaf computing",
  );
  await waitUntil(
    async () =>
      (await tree(rootId)).filter((r) => r.state === "SUCCEEDED" && ["a", "b"].includes(r.call_key ?? "")).length === 2,
    30_000,
    "the quick leaves succeeded",
  );
  await (how === "crash" ? first.crash() : first.stop());
  await parts.probe.openGate(hold);

  const second = await startWorkerProcess(testDb.url, { storage: parts.storageOptions });
  try {
    await waitForJob(parts.engine, parts.database, rootId, "SUCCEEDED", 60_000);
  } finally {
    await second.stop();
  }
  await expectRecovered(rootId, expected);
  const rows = await tree(rootId);
  for (const row of rows.filter((r) => r.call_key !== "")) {
    const starts = await parts.probe.count(row.id, "compute-start");
    expect([row.call_key, starts]).toEqual([row.call_key, row.call_key === "slow" ? 2 : 1]);
  }
}

test(
  "SIGKILL mid-compute: the tree finishes as an uninterrupted run; only the interrupted leaf computes again",
  () => interruptedCompute("crash"),
  180_000,
);

test(
  "SIGTERM mid-compute: the same, the stopping worker records no failure for the interrupted leaf",
  () => interruptedCompute("stop"),
  180_000,
);

test("SIGKILL while the parent waits for its children: finished children and parent steps are not redone", async () => {
  const children = [
    compute("a", 100, 1),
    { key: "held", type: "fixture.gate", params: { gate: "recovery-held", value: 7 }, required: true },
  ];
  await parts.probe.openGate("recovery-control");
  const expected = await (async () => {
    const worker = await startWorkerProcess(testDb.url, { storage: parts.storageOptions });
    try {
      const id = await submitParent([children[0], { ...children[1], params: { gate: "recovery-control", value: 7 } }]);
      await waitForJob(parts.engine, parts.database, id, "SUCCEEDED", 60_000);
      return outcome(await tree(id));
    } finally {
      await worker.stop();
    }
  })();

  const first = await startWorkerProcess(testDb.url, { storage: parts.storageOptions });
  const rootId = await submitParent(children);
  const childId = async (key: string) => (await tree(rootId)).find((r) => r.call_key === key)?.id;
  await waitUntil(
    async () => {
      const [a, held] = [await childId("a"), await childId("held")];
      return (
        a !== undefined &&
        held !== undefined &&
        (await tree(rootId)).some((r) => r.call_key === "a" && r.state === "SUCCEEDED") &&
        (await parts.probe.count(held, "gate-start")) === 1
      );
    },
    30_000,
    "one child done, the other waiting",
  );
  await first.crash();

  const second = await startWorkerProcess(testDb.url, { storage: parts.storageOptions });
  try {
    const held = await childId("held");
    expect(held).toBeDefined();
    await waitUntil(async () => (await parts.probe.count(held as string, "gate-start")) === 2, 30_000, "leaf re-run");
    await parts.probe.openGate("recovery-held");
    await waitForJob(parts.engine, parts.database, rootId, "SUCCEEDED", 60_000);
  } finally {
    await second.stop();
  }
  await expectRecovered(rootId, expected);
  expect(await parts.probe.count(rootId, "parent-begin")).toBe(1);
  expect(await parts.probe.count((await childId("a")) as string, "compute-start")).toBe(1);
}, 180_000);

test("a wait that times out names every node's Job state and DBOS workflow status", async () => {
  // No worker runs: the attempt stays enqueued, which is what a stuck run looks like.
  const { job } = await submit(parts.engine, parts.database, "fixture.gate", { gate: "never-opened" });
  const failure = await waitForJob(parts.engine, parts.database, job.id, "SUCCEEDED", 300).catch((e: Error) => e);
  expect(failure).toBeInstanceOf(Error);
  expect((failure as Error).message).toContain('"job_state":"QUEUED"');
  expect((failure as Error).message).toContain('"dbos_status":"ENQUEUED"');
});
