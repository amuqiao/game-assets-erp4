// The engine's hooks (ADR-0014 §3–§4): the admission hook after the idempotency replay and before any row (roots) or
// after the path lock (children), its frozen basis and deduplicated inputs; `validate_only` as the same use case rolled
// back; the success hook receiving parameters and basis and returning the final, schema-checked result.
import { AppError } from "@erp4/platform";
import { connOf } from "@erp4/platform/connection";
import { createTestDatabase, type TestDatabase } from "@erp4/testkit";
import {
  applyJobsSchema,
  asClient,
  createFixtureEngine,
  type EngineParts,
  submit,
  waitForJob,
} from "@erp4/testkit/jobs";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, test } from "vitest";

let testDb: TestDatabase;
let parts: EngineParts;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await applyJobsSchema(testDb.url);
  parts = createFixtureEngine({ databaseUrl: testDb.url });
  await parts.engine.launchWorker();
});

afterAll(async () => {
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

const validate = (type: string, params: unknown) =>
  asClient(() =>
    parts.database.transaction((tx) =>
      parts.engine.validate(tx, { type, params, source: "CLI", game_id: "example", request_id: "r" }),
    ),
  );

test("a root's hook freezes its basis and binds its inputs once; the commit returns the final result", async () => {
  const { job } = await submit(parts.engine, parts.database, "fixture.hooked", { value: 4, refs: ["a", "b"] });
  expect(job.basis).toMatchObject({ frozen: "v4", inherited: null });
  const done = await waitForJob(parts.engine, parts.database, job.id, "SUCCEEDED");
  expect(done.inputs).toEqual(
    expect.arrayContaining([
      { role: "src", ref_kind: "ITEM", ref_id: "a" },
      { role: "src", ref_kind: "ITEM", ref_id: "b" },
    ]),
  );
  expect(done.inputs).toHaveLength(2);
  expect(done.result).toEqual({ value: 8, frozen: "v4", inherited: null, ref: "ref-4" });
  expect(done.outputs).toEqual({ count: 1, first: { ref_kind: "ITEM", ref_id: "ref-4" } });
});

test("a refusing hook refuses the admission and writes nothing", async () => {
  const before = await count("jobs.jobs");
  await expect(
    submit(parts.engine, parts.database, "fixture.hooked", { value: 1, refuse: true }),
  ).rejects.toMatchObject({ code: "FIXTURE_BROKEN", detail: "hook refused" });
  expect(await count("jobs.jobs")).toBe(before);
});

test("a known key is answered before the hook: same parameters replay, others conflict, never the hook's refusal", async () => {
  const first = await submit(parts.engine, parts.database, "fixture.hooked", { value: 7 }, { idempotency_key: "hk" });
  const again = await submit(parts.engine, parts.database, "fixture.hooked", { value: 7 }, { idempotency_key: "hk" });
  expect(again).toMatchObject({ replayed: true, job: { id: first.job.id } });
  await expect(
    submit(parts.engine, parts.database, "fixture.hooked", { value: 7, refuse: true }, { idempotency_key: "hk" }),
  ).rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_CONFLICT" });
  // Parameters that do not even parse cannot be the accepted ones.
  await expect(
    submit(parts.engine, parts.database, "fixture.hooked", { value: "x" }, { idempotency_key: "hk" }),
  ).rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_CONFLICT" });
});

test("validate_only runs the same use case: the same problems as the submission, and nothing stays", async () => {
  const before = await count("jobs.jobs");
  const inputs = await count("jobs.job_inputs");
  const refused = { value: 2, refuse: true };
  const checked = await validate("fixture.hooked", refused).catch((e: unknown) => e);
  const submitted = await submit(parts.engine, parts.database, "fixture.hooked", refused).catch((e: unknown) => e);
  expect(checked).toBeInstanceOf(AppError);
  expect(submitted).toBeInstanceOf(AppError);
  expect({ code: (checked as AppError).code, detail: (checked as AppError).detail }).toEqual({
    code: (submitted as AppError).code,
    detail: (submitted as AppError).detail,
  });
  await expect(validate("fixture.hooked", { value: 2, refs: ["x"] })).resolves.toBeUndefined();
  expect(await count("jobs.jobs")).toBe(before);
  expect(await count("jobs.job_inputs")).toBe(inputs);
});

test("a child's hook runs at submission; the parent's frozen basis wins over the child's own", async () => {
  const { job } = await submit(parts.engine, parts.database, "fixture.hooked_parent", {
    children: [{ key: "c", type: "fixture.hooked", params: { value: 3, refs: ["r"] }, required: true }],
  });
  await waitForJob(parts.engine, parts.database, job.id, "SUCCEEDED");
  const child = await parts.database.transaction(async (tx) => {
    const result = await connOf(tx).db.execute<{ id: string }>(
      sql`SELECT id FROM jobs.jobs WHERE parent_job_id = ${job.id}`,
    );
    return parts.engine.readJob(tx, result.rows[0]?.id as string);
  });
  expect(child).toMatchObject({
    basis: { frozen: "v3", inherited: "from-parent" },
    result: { value: 6, frozen: "v3", inherited: "from-parent", ref: "ref-3" },
    inputs: [{ role: "src", ref_kind: "ITEM", ref_id: "r" }],
  });
});

test("a child refused by its hook fails its parent with the hook's code", async () => {
  const { job } = await submit(parts.engine, parts.database, "fixture.hooked_parent", {
    children: [{ key: "c", type: "fixture.hooked", params: { value: 5, refuse: true }, required: true }],
  });
  const failed = await waitForJob(parts.engine, parts.database, job.id, "FAILED");
  expect(failed.failure).toMatchObject({ code: "FIXTURE_BROKEN", detail: "c: hook refused", retryable: false });
  expect(failed.child_count).toBe(0);
});
