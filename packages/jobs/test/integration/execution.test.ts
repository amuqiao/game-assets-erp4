// Leaf execution on a launched worker: results, outputs and cost; failures; the engine-level automatic retry loop and
// its cancellable backoff; deadlines; the thread pool and its abort; the code fingerprint; manual retry and `handled`.
import { DBOSClient } from "@dbos-inc/dbos-sdk";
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
import { afterAll, beforeAll, expect, test } from "vitest";

let testDb: TestDatabase;
let parts: EngineParts;
let client: DBOSClient;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await applyJobsSchema(testDb.url);
  parts = createFixtureEngine({ databaseUrl: testDb.url });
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
const wait = (id: string, until: Parameters<typeof waitForJob>[3], timeoutMs?: number) =>
  waitForJob(parts.engine, parts.database, id, until, timeoutMs);
const attemptsOf = (id: string) => parts.database.transaction((tx) => parts.engine.readAttempts(tx, id));
const idle = (attemptId: string) =>
  waitUntil(() => !parts.engine.inFlight().includes(attemptId), 15_000, `attempt ${attemptId} left the worker`);

test("a leaf succeeds: result parsed, outputs registered in the success transaction, cost recorded on the attempt", async () => {
  const id = await run("fixture.ok", { value: 21, cost_micros: 1_500 });
  const job = await wait(id, "SUCCEEDED");
  expect(job).toMatchObject({
    result: { value: 42 },
    failure: null,
    outputs: { count: 1, first: { ref_kind: "ITEM", ref_id: `item-${id}` } },
    cost: { status: "CONFIRMED", micros: { USD: 1_500 } },
    handled: false,
  });
  expect(job.started_at).not.toBeNull();
  expect(job.finished_at).not.toBeNull();
  expect(await attemptsOf(id)).toMatchObject([{ attempt: 1, state: "SUCCEEDED", auto_retries: 0 }]);
  // Execution runs in the submitting request's context, as source JOB with the Job's id (ADR-0021 §2).
  expect(await parts.probe.count(id, `context:test-request:JOB:${id}`)).toBe(1);
});

test("automatic retry: a listed code is retried within the same attempt until it succeeds", async () => {
  const id = await run("fixture.flaky", { failures: 2 });
  await wait(id, "SUCCEEDED");
  expect(await parts.probe.count(id, "flaky")).toBe(3);
  expect(await attemptsOf(id)).toMatchObject([{ attempt: 1, state: "SUCCEEDED", auto_retries: 2 }]);
});

test("automatic retry stops at a code it does not list, and at an unknown spending", async () => {
  const broken = await run("fixture.flaky", { failures: 2, code: "FIXTURE_BROKEN" });
  const unknown = await run("fixture.flaky", { failures: 2, code: "COST_UNKNOWN" });
  expect(await wait(broken, "FAILED")).toMatchObject({ failure: { code: "FIXTURE_BROKEN", retryable: false } });
  const costUnknown = await wait(unknown, "FAILED");
  expect(costUnknown).toMatchObject({
    failure: { code: "COST_UNKNOWN", retryable: false },
    cost: { status: "PENDING" },
    actions: { retry: { allowed: false, reason_code: "JOB_NOT_RETRYABLE" } },
  });
  expect(await parts.probe.count(broken, "flaky")).toBe(1);
  expect(await parts.probe.count(unknown, "flaky")).toBe(1);
  await expect(asClient(() => parts.engine.retry(unknown))).rejects.toMatchObject({ code: "JOB_NOT_RETRYABLE" });
});

test("retries used up: the attempt fails retryable; manual retry opens attempt 2; handled resets and is set by success", async () => {
  const id = await run("fixture.flaky", { failures: 5 });
  const failed = await wait(id, "FAILED");
  expect(failed).toMatchObject({
    attempt: 1,
    failure: { code: "FIXTURE_FLAKY", retryable: true, title: "夹具：偶发失败" },
    actions: {
      retry: { allowed: true },
      cancel: { allowed: false, reason_code: "JOB_ALREADY_FINISHED" },
      set_handled: { allowed: true },
      rerun: { allowed: true },
    },
  });
  expect(await parts.probe.count(id, "flaky")).toBe(4);
  expect(await attemptsOf(id)).toMatchObject([{ attempt: 1, state: "FAILED", auto_retries: 3 }]);

  await asClient(() => parts.engine.setHandled(id, true));
  expect((await readJob(parts.engine, parts.database, id)).handled).toBe(true);
  await expect(
    asClient(() => parts.engine.setHandled("00000000-0000-7000-8000-000000000000", true)),
  ).rejects.toMatchObject({
    code: "NOT_FOUND",
  });

  await asClient(() => parts.engine.retry(id));
  // A double click: the second retry finds the Job no longer failed.
  await expect(asClient(() => parts.engine.retry(id))).rejects.toMatchObject({ code: "JOB_NOT_RETRYABLE" });
  const done = await wait(id, "SUCCEEDED");
  expect(done).toMatchObject({ attempt: 2, handled: true, failure: null });
  expect(await attemptsOf(id)).toMatchObject([
    { attempt: 1, state: "FAILED" },
    { attempt: 2, state: "SUCCEEDED", auto_retries: 1 },
  ]);
  expect(parts.audit.entries.map((e) => e.action)).toEqual(expect.arrayContaining(["JOB_SET_HANDLED", "JOB_RETRY"]));
  await expect(asClient(() => parts.engine.setHandled(id, false))).rejects.toMatchObject({
    code: "JOB_NOT_HANDLEABLE",
  });
});

test("a cancel during the backoff shows CANCELED at once and no further execution happens", async () => {
  const id = await run("fixture.backoff", {});
  await waitUntil(async () => (await attemptsOf(id))[0]?.auto_retries === 1, 15_000, "first backoff started");
  await asClient(() => parts.engine.cancel(id));
  expect((await readJob(parts.engine, parts.database, id)).state).toBe("CANCELED");
  const [attempt] = await attemptsOf(id);
  // DBOS lets the durable sleep run out, then the workflow stops before its next step (ADR-0015 M1 conclusion).
  await idle(attempt?.id as string);
  expect(await parts.probe.count(id, "backoff")).toBe(1);
  expect((await readJob(parts.engine, parts.database, id)).state).toBe("CANCELED");
});

test("a deadline fails the attempt with JOB_TIMEOUT (retryable), unlike a cancel", async () => {
  const id = await run("fixture.gate_timeout", { gate: "never-timeout" });
  await waitUntil(async () => (await parts.probe.count(id, "gate-start")) === 1, 30_000, "the leaf is running");
  // The deadline counts from the start of the run: the clock jumps past `timeout_ms` instead of the test waiting.
  parts.clock.advance(31_000);
  expect(await wait(id, "FAILED")).toMatchObject({
    failure: { code: "JOB_TIMEOUT", retryable: true, detail: "运行中超过截止时间" },
  });
  expect(await parts.probe.count(id, "gate-end")).toBe(0);
});

test("a leaf whose backoff outlives the deadline does not start again; JOB_TIMEOUT is never retried automatically", async () => {
  const id = await run("fixture.flaky_deadline", { failures: 10 });
  await waitUntil(async () => (await parts.probe.count(id, "flaky")) === 1, 30_000, "the first execution ran");
  parts.clock.advance(31_000);
  expect(await wait(id, "FAILED")).toMatchObject({ failure: { code: "JOB_TIMEOUT", retryable: true } });
  // One execution, one backoff past the deadline, then the timeout without executing (and without retrying it).
  expect(await parts.probe.count(id, "flaky")).toBe(1);
  expect(await attemptsOf(id)).toMatchObject([{ state: "FAILED", auto_retries: 1 }]);
});

test("an orchestration past its deadline fails JOB_TIMEOUT at its next step instead of going on", async () => {
  const id = await run("fixture.late_steps", {});
  expect(await wait(id, "FAILED")).toMatchObject({ failure: { code: "JOB_TIMEOUT", retryable: true } });
  expect(await parts.probe.count(id, "after-deadline")).toBe(0);
});

test("orchestration progress is a checkpointed step (a replay does not write it again)", async () => {
  const id = await run("fixture.progress", {});
  expect(await wait(id, "SUCCEEDED")).toMatchObject({ progress: { done: 2, failed: 0, total: 2 } });
  const [attempt] = await attemptsOf(id);
  const steps = (await client.listWorkflowSteps(attempt?.id as string)) ?? [];
  expect(steps.map((s) => s.name).filter((n) => n === "progress")).toHaveLength(2);
});

test("admitted output types filter entire pages and never infer an absent scope", async () => {
  const submitScoped = (value: number, output_types: string[]) =>
    submit(parts.engine, parts.database, "fixture.ok", { value }, { basis: { output_types } });
  const a = await submitScoped(71, ["scope.a", "scope.b"]);
  const b = await submitScoped(72, ["scope.b"]);
  const other = await run("fixture.ok", { value: 73 });
  const page = (offset: number) =>
    parts.database.transaction((tx) =>
      parts.engine.listJobs(tx, { game_id: "example", output_type: "scope.b", output_type_known: true }, [], {
        offset,
        limit: 1,
      }),
    );
  const first = await page(0),
    second = await page(1);
  expect([first.total, second.total]).toEqual([2, 2]);
  expect(new Set([...first.items, ...second.items].map((j) => j.id))).toEqual(new Set([a.job.id, b.job.id]));
  const unknown = await parts.database.transaction((tx) =>
    parts.engine.listJobs(tx, { game_id: "example", output_type_known: false }, [], { offset: 0, limit: 100 }),
  );
  expect(unknown.items.some((j) => j.id === other)).toBe(true);
  expect(unknown.items.some((j) => j.id === a.job.id)).toBe(false);
});
test("outputs keep the registrant's order: `first` is the lowest position, not the lowest id", async () => {
  // Registered in an order that sorts differently by id, so `first` cannot come from a by-id ordering.
  const id = await run("fixture.ok", { value: 1, outputs: ["ref-b", "ref-c", "ref-a"] });
  const job = await wait(id, "SUCCEEDED");
  expect(job.outputs).toEqual({ count: 3, first: { ref_kind: "ITEM", ref_id: "ref-b" } });
  const listed = await parts.database.transaction((tx) =>
    parts.engine.listJobs(tx, { game_id: "example", output_ref: { kind: "ITEM", id: "ref-a" } }, [], {
      offset: 0,
      limit: 10,
    }),
  );
  expect(listed.items.map((j) => [j.id, j.outputs])).toEqual([
    [id, { count: 3, first: { ref_kind: "ITEM", ref_id: "ref-b" } }],
  ]);
});

test("a success transaction refused by the type's commit fails the attempt and writes nothing", async () => {
  const id = await run("fixture.commit_rejects", { value: 1 });
  expect(await wait(id, "FAILED")).toMatchObject({
    failure: { code: "FIXTURE_BROKEN", detail: "commit refused" },
    result: null,
    outputs: { count: 0 },
  });
});

test("the worker registers the single minute schedule, without backfill", async () => {
  expect(await client.getSchedule("erp4.engine_minute")).toMatchObject({
    workflowName: "erp4.engine_tick",
    schedule: "* * * * *",
    automaticBackfill: false,
  });
});

test("ctx.compute runs on the thread pool", async () => {
  const id = await run("fixture.compute", { ms: 10, value: 21 });
  expect(await wait(id, "SUCCEEDED")).toMatchObject({ result: { value: 42 } });
});

test("a cancel aborts the thread pool task at once", async () => {
  const id = await run("fixture.compute", { ms: 60_000, value: 1 });
  await waitUntil(async () => (await parts.probe.count(id, "compute-start")) === 1, 15_000, "compute started");
  const [attempt] = await attemptsOf(id);
  await asClient(() => parts.engine.cancel(id));
  // The task would sleep a minute; the cancel signal terminates its thread within about a second.
  await idle(attempt?.id as string);
  expect(await parts.probe.count(id, "compute-end")).toBe(0);
  expect((await readJob(parts.engine, parts.database, id)).state).toBe("CANCELED");
});

test("changed code: an attempt with another fingerprint fails JOB_BASIS_CHANGED and cannot be retried", async () => {
  const old = createFixtureEngine({ databaseUrl: testDb.url, codeVersion: "previous-release" });
  await old.engine.connect();
  try {
    const { job } = await submit(old.engine, old.database, "fixture.ok", { value: 1 });
    const failed = await wait(job.id, "FAILED");
    expect(failed).toMatchObject({
      failure: { code: "JOB_BASIS_CHANGED", retryable: false },
      actions: { retry: { allowed: false, reason_code: "JOB_RETRY_BASIS_CHANGED", reason: "游戏代码已更新" } },
    });
    expect(await parts.probe.count(job.id, "ok")).toBe(0);
    await expect(asClient(() => parts.engine.retry(job.id))).rejects.toMatchObject({ code: "JOB_RETRY_BASIS_CHANGED" });
  } finally {
    await old.engine.shutdown();
    await old.probe.close();
    await old.database.close();
  }
});

test("partitioned queue: Jobs with a key run", async () => {
  const ids = await Promise.all([
    run("fixture.partitioned", { key: "p1", value: 1 }),
    run("fixture.partitioned", { key: "p2", value: 2 }),
  ]);
  for (const id of ids) await wait(id, "SUCCEEDED");
});

const PROBLEMS = [
  { slot_index: 0, cell_id: "c1", code: "EXAMPLE_EMPTY", message: "第 1 位第 1 格为空" },
  { slot_index: 2, code: "EXAMPLE_TOO_SHORT", message: "第 3 位的便签太短" },
];

test.each(["fixture.rejected", "fixture.rejected_step"])(
  "%s: problems[] come back through the checkpoint onto the Job's and the attempt's failure",
  async (type) => {
    const id = await run(type, { problems: PROBLEMS });
    const job = await wait(id, "FAILED");
    expect(job.failure).toEqual({
      code: "ALBUM_EXPORT_REJECTED",
      title: "夹具：导出被拒",
      hint: null,
      retryable: false,
      detail: "2 处",
      problems: PROBLEMS,
    });
    expect((await attemptsOf(id))[0]?.failure).toEqual(job.failure);
  },
);

test.each(["fixture.rejected", "fixture.rejected_step"])(
  "%s: a member its code does not register fails INTERNAL_ERROR and shows no member",
  async (type) => {
    const id = await run(type, { problems: PROBLEMS, member: "holders" });
    const job = await wait(id, "FAILED");
    expect(job.failure).toMatchObject({ code: "INTERNAL_ERROR" });
    expect(job.failure).not.toHaveProperty("holders");
    expect(job.failure).not.toHaveProperty("problems");
  },
);
