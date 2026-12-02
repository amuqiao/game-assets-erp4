// Parent and child Jobs on a launched worker (ADR-0015): required and optional children, batch-like tolerance, manual
// retry reusing succeeded children, parameter drift, cancel recursion, the late-write guard, the parent's deadline,
// cost roll-up, and waking a waiting parent by NOTIFY (the re-check here is a minute, far beyond the test's patience).
import { connOf } from "@erp4/platform/connection";
import { createTestDatabase, type TestDatabase } from "@erp4/testkit";
import {
  applyJobsSchema,
  asClient,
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

beforeAll(async () => {
  testDb = await createTestDatabase();
  await applyJobsSchema(testDb.url);
  parts = createFixtureEngine({ databaseUrl: testDb.url, engine: { recheckMs: 60_000 } });
  await parts.engine.launchWorker();
});

afterAll(async () => {
  await parts.engine.shutdown();
  await parts.probe.close();
  await parts.database.close();
  await testDb.drop();
});

interface Child {
  readonly key: string;
  readonly type: string;
  readonly params: Record<string, unknown>;
  readonly required: boolean;
}

const parent = (children: Child[], type = "fixture.parent") =>
  submit(parts.engine, parts.database, type, { children }).then((a) => a.job.id);
const wait = (id: string, until: Parameters<typeof waitForJob>[3], timeoutMs?: number) =>
  waitForJob(parts.engine, parts.database, id, until, timeoutMs);
const job = (id: string) => readJob(parts.engine, parts.database, id);

/** The child of `parentId` under `callKey`, once it exists. */
async function child(parentId: string, callKey: string): Promise<string> {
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
    15_000,
    `child ${callKey}`,
  );
  return id as string;
}

const attemptIdsOf = async (id: string) =>
  (await parts.database.transaction((tx) => parts.engine.readAttempts(tx, id))).map((a) => a.id);

test("a required child's failure fails the parent at once and closes its siblings", async () => {
  const id = await parent([
    { key: "slow", type: "fixture.gate", params: { gate: "never-1" }, required: true },
    { key: "bad", type: "fixture.flaky", params: { failures: 1, code: "FIXTURE_BROKEN" }, required: true },
  ]);
  const failed = await wait(id, "FAILED");
  expect(failed.failure).toMatchObject({ code: "JOB_CHILD_FAILED", retryable: false, detail: "bad" });
  const slow = await child(id, "slow");
  expect((await job(slow)).state).toBe("CANCELED");
  expect((await job(await child(id, "bad"))).state).toBe("FAILED");
  expect(failed.child_count).toBe(2);
  const slowAttempts = await attemptIdsOf(slow);
  await waitUntil(() => !parts.engine.inFlight().some((w) => slowAttempts.includes(w)), 15_000, "sibling stopped");
  expect(await parts.probe.count(slow, "gate-end")).toBe(0);
});

test("an optional child's failure lets the parent go on; retrying that child is refused", async () => {
  const id = await parent([
    { key: "a", type: "fixture.ok", params: { value: 1 }, required: true },
    { key: "b", type: "fixture.flaky", params: { failures: 1, code: "FIXTURE_BROKEN" }, required: false },
  ]);
  const done = await wait(id, "SUCCEEDED");
  expect(done.result).toEqual({ outcomes: { a: "SUCCEEDED", b: "FAILED" } });
  const b = await child(id, "b");
  expect((await job(b)).actions.retry).toMatchObject({ allowed: false, reason_code: "JOB_NOT_RETRYABLE" });
  expect((await job(b)).actions.cancel).toMatchObject({ allowed: false, reason_code: "JOB_NOT_CANCELABLE" });
});

test("waiting hands optional children's ends back to the orchestration code, failures with their code", async () => {
  const id = await parent(
    [
      { key: "a", type: "fixture.ok", params: { value: 2 }, required: true },
      { key: "b", type: "fixture.flaky", params: { failures: 1, code: "FIXTURE_BROKEN" }, required: false },
    ],
    "fixture.collect",
  );
  const done = await wait(id, "SUCCEEDED");
  const [a, b] = [await child(id, "a"), await child(id, "b")];
  expect(done.result).toEqual({
    waited: {
      kind: "DONE",
      children: {
        a: { state: "SUCCEEDED", job_id: a, result: { value: 4 } },
        b: { state: "FAILED", job_id: b, code: "FIXTURE_BROKEN", retryable: false },
      },
    },
  });
});

test("manual retry of a failed child lands on the root and reuses the succeeded sibling", async () => {
  const id = await parent([
    { key: "a", type: "fixture.ok", params: { value: 1 }, required: true },
    // Four failures exhaust the automatic retries (1 + 3); the fifth execution succeeds.
    { key: "b", type: "fixture.flaky", params: { failures: 4 }, required: true },
  ]);
  const failed = await wait(id, "FAILED");
  expect(failed.failure).toMatchObject({ code: "JOB_CHILD_FAILED", retryable: true });
  const [a, b] = [await child(id, "a"), await child(id, "b")];
  expect((await job(b)).actions.retry).toEqual({ allowed: true });

  const root = await asClient(() => parts.engine.retry(id, b));
  expect(root).toBe(id);
  const done = await wait(id, "SUCCEEDED");
  expect(done).toMatchObject({ attempt: 2, result: { outcomes: { a: "SUCCEEDED", b: "SUCCEEDED" } } });
  expect(await job(a)).toMatchObject({ attempt: 1, state: "SUCCEEDED" });
  expect(await parts.probe.count(a, "ok")).toBe(1);
  expect(await job(b)).toMatchObject({ attempt: 2, state: "SUCCEEDED" });
  const bAttempts = await parts.database.transaction((tx) => parts.engine.readAttempts(tx, b));
  expect(bAttempts.map((x) => x.parent_attempt)).toEqual([1, 2]);
  await expect(asClient(() => parts.engine.retry(id, "00000000-0000-7000-8000-000000000000"))).rejects.toMatchObject({
    code: "JOB_NODE_NOT_IN_CHAIN",
  });
});

test("batch-like: failed entries fail the parent without canceling others; retry reruns only the failed entry", async () => {
  const id = await submit(parts.engine, parts.database, "fixture.batch", {
    entries: [{ failures: 0 }, { failures: 4 }, { failures: 0 }],
  }).then((a) => a.job.id);
  const failed = await wait(id, "FAILED");
  expect(failed.failure).toMatchObject({ code: "JOB_CHILD_FAILED", detail: "entry:1" });
  const entries = await Promise.all([0, 1, 2].map((i) => child(id, `entry:${i}`)));
  expect((await Promise.all(entries.map(job))).map((j) => j.state)).toEqual(["SUCCEEDED", "FAILED", "SUCCEEDED"]);
  await asClient(() => parts.engine.retry(id));
  await wait(id, "SUCCEEDED");
  expect((await Promise.all(entries.map(job))).map((j) => j.attempt)).toEqual([1, 2, 1]);
  expect(await parts.probe.count(entries[0] as string, "flaky")).toBe(1);
});

test("a child whose parameters drift between parent attempts is refused with JOB_CHILD_MISMATCH", async () => {
  const id = await submit(parts.engine, parts.database, "fixture.drifting", { failures: 4 }).then((a) => a.job.id);
  await wait(id, "FAILED");
  await asClient(() => parts.engine.retry(id));
  const failed = await wait(id, (j) => j.attempt === 2 && j.state === "FAILED");
  expect(failed.failure).toMatchObject({ code: "JOB_CHILD_MISMATCH", retryable: false, detail: "a" });
});

test("cancel closes the whole tree at once, refuses children and finished roots, and stops the children's work", async () => {
  const id = await parent([
    { key: "x", type: "fixture.gate", params: { gate: "never-2" }, required: true },
    { key: "y", type: "fixture.gate", params: { gate: "never-3" }, required: false },
  ]);
  const [x, y] = [await child(id, "x"), await child(id, "y")];
  await waitUntil(
    async () => (await parts.probe.count(x, "gate-start")) + (await parts.probe.count(y, "gate-start")) === 2,
  );
  await expect(asClient(() => parts.engine.cancel(x))).rejects.toMatchObject({ code: "JOB_NOT_CANCELABLE" });
  await asClient(() => parts.engine.cancel(id));
  expect((await Promise.all([id, x, y].map(job))).map((j) => j.state)).toEqual(["CANCELED", "CANCELED", "CANCELED"]);
  await expect(asClient(() => parts.engine.cancel(id))).rejects.toMatchObject({ code: "JOB_ALREADY_FINISHED" });
  const workflows = [...(await attemptIdsOf(id)), ...(await attemptIdsOf(x)), ...(await attemptIdsOf(y))];
  await waitUntil(() => !parts.engine.inFlight().some((w) => workflows.includes(w)), 15_000, "tree left the worker");
  expect(await parts.probe.count(x, "gate-end")).toBe(0);
  expect(await parts.probe.count(y, "gate-end")).toBe(0);
  expect(parts.audit.entries.at(-1)).toMatchObject({ action: "JOB_CANCEL", object: { id } });
});

test("late-write guard: a child finishing under an ended ancestor writes no result and closes itself", async () => {
  const id = await parent([{ key: "late", type: "fixture.gate", params: { gate: "late" }, required: true }]);
  const late = await child(id, "late");
  await waitUntil(async () => (await parts.probe.count(late, "gate-start")) === 1);
  // The root ended without reaching its child (as when a cancel's snapshot missed it).
  await parts.database.transaction(async (tx) => {
    await connOf(tx).db.execute(sql`UPDATE jobs.attempts SET state = 'CANCELED' WHERE job_id = ${id}`);
    await connOf(tx).db.execute(sql`UPDATE jobs.jobs SET state = 'CANCELED' WHERE id = ${id}`);
  });
  await parts.probe.openGate("late");
  const closed = await wait(late, "CANCELED");
  expect(closed).toMatchObject({ result: null, outputs: { count: 0 } });
  expect(await parts.probe.count(late, "gate-end")).toBe(1);
});

test("the parent's deadline fails it with JOB_TIMEOUT and ends the children (they inherit it)", async () => {
  const id = await parent(
    [{ key: "slow", type: "fixture.gate", params: { gate: "never-4" }, required: true }],
    "fixture.deadline_parent",
  );
  const slowId = await child(id, "slow");
  await waitUntil(async () => (await parts.probe.count(slowId, "gate-start")) === 1, 30_000, "the child is running");
  parts.clock.advance(31_000);
  expect(await wait(id, "FAILED")).toMatchObject({ failure: { code: "JOB_TIMEOUT", retryable: true } });
  // The child inherited the same deadline: it either timed out itself or was closed by its parent, whichever came first.
  const slow = await job(await child(id, "slow"));
  expect(slow.state === "CANCELED" || slow.failure?.code === "JOB_TIMEOUT").toBe(true);
  expect(await parts.probe.count(slow.id, "gate-end")).toBe(0);
});

test("a waiting parent wakes by NOTIFY when its child ends", async () => {
  const id = await parent([{ key: "g", type: "fixture.gate", params: { gate: "notify" }, required: true }]);
  const g = await child(id, "g");
  await waitUntil(async () => (await parts.probe.count(g, "gate-start")) === 1);
  await parts.probe.openGate("notify");
  // The re-check is 60 s: finishing well within 10 s means the notification woke the parent.
  await wait(id, "SUCCEEDED", 10_000);
});

test("cost: each attempt keeps its own spending; the root's cost includes the attempts it opened", async () => {
  const id = await parent([
    { key: "a", type: "fixture.ok", params: { value: 1, cost_micros: 1_000 }, required: true },
    { key: "b", type: "fixture.ok", params: { value: 2, cost_micros: 2_500 }, required: true },
  ]);
  expect((await wait(id, "SUCCEEDED")).cost).toEqual({ status: "CONFIRMED", micros: { USD: 3_500 } });
  expect((await job(await child(id, "a"))).cost).toEqual({ status: "CONFIRMED", micros: { USD: 1_000 } });
});

test("orchestration code that swallows the end of its attempt cannot turn it into a success", async () => {
  const id = await submit(parts.engine, parts.database, "fixture.swallowing", {}).then((a) => a.job.id);
  const failed = await wait(id, "FAILED");
  expect(failed.failure).toMatchObject({ code: "JOB_CHILD_FAILED", retryable: false, detail: "bad" });
  // Once the attempt ended, the code's further context calls do not run.
  expect(await parts.probe.count(id, "swallowed")).toBe(0);
});

// Three levels: a child that submits children of its own (M4's bead car is the first real one).
const middle = (children: Child[]): Child => ({
  key: "mid",
  type: "fixture.parent",
  params: { children },
  required: true,
});

test("three levels: a grandchild hangs under its parent in the root's tree, and the tree completes bottom-up", async () => {
  const id = await parent(
    [
      middle([{ key: "leaf", type: "fixture.ok", params: { value: 3 }, required: true }]),
      { key: "side", type: "fixture.ok", params: { value: 1 }, required: true },
    ],
    "fixture.nest",
  );
  const done = await wait(id, "SUCCEEDED");
  expect(done.result).toEqual({ outcomes: { mid: "SUCCEEDED", side: "SUCCEEDED" } });
  const mid = await child(id, "mid");
  const leaf = await child(mid, "leaf");
  expect(await job(mid)).toMatchObject({
    state: "SUCCEEDED",
    parent_job_id: id,
    root_job_id: id,
    child_count: 1,
    result: { outcomes: { leaf: "SUCCEEDED" } },
  });
  expect(await job(leaf)).toMatchObject({
    state: "SUCCEEDED",
    parent_job_id: mid,
    root_job_id: id,
    result: { value: 6 },
  });
  expect(done.child_count).toBe(2);
});

test("three levels: a required grandchild's failure fails its parent, then the root, along the chain", async () => {
  const id = await parent(
    [
      middle([
        { key: "bad", type: "fixture.flaky", params: { failures: 1, code: "FIXTURE_BROKEN" }, required: true },
        { key: "slow", type: "fixture.gate", params: { gate: "never-nest-1" }, required: true },
      ]),
      { key: "uncle", type: "fixture.gate", params: { gate: "never-nest-2" }, required: true },
    ],
    "fixture.nest",
  );
  const failed = await wait(id, "FAILED");
  expect(failed.failure).toMatchObject({ code: "JOB_CHILD_FAILED", detail: "mid", retryable: false });
  const mid = await child(id, "mid");
  expect((await job(mid)).failure).toMatchObject({ code: "JOB_CHILD_FAILED", detail: "bad", retryable: false });
  expect((await job(await child(mid, "bad"))).failure).toMatchObject({ code: "FIXTURE_BROKEN" });
  expect((await job(await child(mid, "slow"))).state).toBe("CANCELED");
  expect((await job(await child(id, "uncle"))).state).toBe("CANCELED");
});

test("three levels: cancelling the root closes every level and stops the grandchildren's work", async () => {
  const id = await parent(
    [
      middle([{ key: "deep", type: "fixture.gate", params: { gate: "never-nest-3" }, required: true }]),
      { key: "near", type: "fixture.gate", params: { gate: "never-nest-4" }, required: true },
    ],
    "fixture.nest",
  );
  const mid = await child(id, "mid");
  const [deep, near] = [await child(mid, "deep"), await child(id, "near")];
  await waitUntil(
    async () => (await parts.probe.count(deep, "gate-start")) + (await parts.probe.count(near, "gate-start")) === 2,
  );
  await expect(asClient(() => parts.engine.cancel(mid))).rejects.toMatchObject({ code: "JOB_NOT_CANCELABLE" });
  await asClient(() => parts.engine.cancel(id));
  expect((await Promise.all([id, mid, deep, near].map(job))).map((j) => j.state)).toEqual([
    "CANCELED",
    "CANCELED",
    "CANCELED",
    "CANCELED",
  ]);
  const workflows = (await Promise.all([id, mid, deep, near].map(attemptIdsOf))).flat();
  await waitUntil(() => !parts.engine.inFlight().some((w) => workflows.includes(w)), 15_000, "tree left the worker");
  expect(await parts.probe.count(deep, "gate-end")).toBe(0);
  expect(await parts.probe.count(near, "gate-end")).toBe(0);
});
