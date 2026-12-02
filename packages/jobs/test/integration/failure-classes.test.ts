// Failure classification on a launched worker (ADR-0014 §5): infrastructure faults are INTERNAL_ERROR and retryable
// (the leaf's automatic retry takes them again), programming errors of Job code are JOB_EXECUTION_ERROR and never
// retried, and a result that does not match its schema is JOB_RESULT_INVALID at all four result boundaries.
import { createTestDatabase, type TestDatabase } from "@erp4/testkit";
import { applyJobsSchema, createFixtureEngine, type EngineParts, submit, waitForJob } from "@erp4/testkit/jobs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

let testDb: TestDatabase;
let parts: EngineParts;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await applyJobsSchema(testDb.url);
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

const failed = async (type: string, params: unknown) => {
  const { job } = await submit(parts.engine, parts.database, type, params);
  return waitForJob(parts.engine, parts.database, job.id, "FAILED");
};

describe("infrastructure faults: INTERNAL_ERROR, retryable, no diagnostic in the record", () => {
  test.each(["pg_disconnect", "fetch_failed", "s3_timeout", "piscina_crash"])("%s", async (kind) => {
    const job = await failed("fixture.fault", { kind });
    expect(job.failure).toMatchObject({ code: "INTERNAL_ERROR", retryable: true });
    expect(job.failure).not.toHaveProperty("detail");
    // `INTERNAL_ERROR` is listed for the fixture's automatic retry: it ran twice, as a retryable failure does.
    expect(await parts.probe.count(job.id, `fault:${kind}`)).toBe(2);
  });
});

describe("programming errors of Job code: JOB_EXECUTION_ERROR, not retryable, with the error's name and message", () => {
  test("a plain Error", async () => {
    const job = await failed("fixture.fault", { kind: "plain" });
    expect(job.failure).toMatchObject({
      code: "JOB_EXECUTION_ERROR",
      retryable: false,
      detail: "Error: solver diverged",
    });
    // Not retried automatically either: the code is not in the leaf's `retry.on`, and could not succeed.
    expect(await parts.probe.count(job.id, "fault:plain")).toBe(1);
    expect(job.actions.retry).toMatchObject({ allowed: false });
  });

  test("a ZodError and a TypeError", async () => {
    expect((await failed("fixture.fault", { kind: "zod" })).failure).toMatchObject({
      code: "JOB_EXECUTION_ERROR",
      detail: expect.stringContaining("ZodError"),
    });
    expect((await failed("fixture.fault", { kind: "type_error" })).failure).toMatchObject({
      code: "JOB_EXECUTION_ERROR",
      detail: expect.stringContaining("TypeError"),
    });
  });

  test("an error thrown inside a thread-pool task", async () => {
    expect((await failed("fixture.fault", { kind: "task_error" })).failure).toMatchObject({
      code: "JOB_EXECUTION_ERROR",
      retryable: false,
      detail: "Error: solver diverged",
    });
  });

  test("an orchestration body or one of its steps", async () => {
    for (const at of ["body", "step"])
      expect((await failed("fixture.fault_run", { at })).failure).toMatchObject({
        code: "JOB_EXECUTION_ERROR",
        retryable: false,
        detail: "Error: solver diverged",
      });
  });

  test("an infrastructure fault in an orchestration step is still INTERNAL_ERROR", async () => {
    expect((await failed("fixture.fault_run", { at: "infra" })).failure).toMatchObject({
      code: "INTERNAL_ERROR",
      retryable: true,
    });
  });
});

describe("a result that does not match its schema: JOB_RESULT_INVALID with the field path, at all four boundaries", () => {
  test.each([
    ["a leaf's result", "fixture.fault", { kind: "bad_result" }, /^value: /],
    ["a success hook's result", "fixture.fault_commit", {}, /^value: /],
    ["a file-writing leaf's value", "fixture.fault_files", {}, /^count: /],
    ["an orchestration's result", "fixture.fault_run", { at: "result" }, /^value: /],
  ])("%s", async (_, type, params, path) => {
    const job = await failed(type, params);
    expect(job.failure).toMatchObject({ code: "JOB_RESULT_INVALID", retryable: false });
    expect(job.failure?.detail).toMatch(path);
  });
});

describe("retryability travels with the failure record up the tree (ADR-0015 §4)", () => {
  test("a required child that cannot be retried makes its parent's JOB_CHILD_FAILED not retryable", async () => {
    const job = await failed("fixture.parent", {
      children: [{ key: "bad", type: "fixture.fault", params: { kind: "plain" }, required: true }],
    });
    expect(job.failure).toMatchObject({ code: "JOB_CHILD_FAILED", retryable: false, detail: "bad" });
  });

  test("a retryable child failure keeps the parent retryable", async () => {
    const job = await failed("fixture.parent", {
      children: [{ key: "bad", type: "fixture.fault", params: { kind: "pg_disconnect" }, required: true }],
    });
    expect(job.failure).toMatchObject({ code: "JOB_CHILD_FAILED", retryable: true });
  });
});
