// Object actions and the caller's precheck at admission (ADR-0014 §2–§3): an OBJECT_ACTION type is admitted only with
// the object-action flag (POST /jobs refuses it), yet the same key through POST /jobs replays an existing one; the
// caller's precheck runs after the replay and before the type's admission hook, on the validate_only path too.
import { AppError } from "@erp4/platform";
import { connOf } from "@erp4/platform/connection";
import { createTestDatabase, type TestDatabase } from "@erp4/testkit";
import { applyJobsSchema, createFixtureEngine, type EngineParts, type Submission, submit } from "@erp4/testkit/jobs";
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
  await parts.engine.connect();
});

afterAll(async () => {
  await parts.engine.shutdown();
  await parts.probe.close();
  await parts.database.close();
  parts.storage.close();
  await testDb.drop();
});

const jobCount = () =>
  parts.database.transaction(async (tx) => {
    const result = await connOf(tx).db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM jobs.jobs`);
    return result.rows[0]?.n ?? 0;
  });

const TARGET = { kind: "ALBUM", id: "obj-1", action: "allocate" } as const;
const action = (params: Record<string, unknown>, extra: Submission = {}) =>
  submit(parts.engine, parts.database, "fixture.object_action", params, extra);
const viaAction = (params: Record<string, unknown>, extra: Submission = {}) =>
  action(params, { via_object_action: true, target: TARGET, ...extra });

/** A precheck that counts its calls and refuses when told to (as `If-Match` would with 412). */
function precheck(refuse = false) {
  const calls = { n: 0 };
  return {
    calls,
    check: async () => {
      calls.n += 1;
      if (refuse) throw new AppError("PRECONDITION_FAILED", { detail: "revision changed" });
    },
  };
}

test("POST /jobs (no flag) refuses an object-action type with JOB_TYPE_NOT_SUBMITTABLE, validate_only too", async () => {
  const before = await jobCount();
  await expect(action({ object_id: "obj-1", value: 1 })).rejects.toMatchObject({ code: "JOB_TYPE_NOT_SUBMITTABLE" });
  await expect(
    parts.database.transaction((tx) =>
      parts.engine.validate(tx, {
        game_id: "example",
        type: "fixture.object_action",
        params: { object_id: "obj-1", value: 1 },
        source: "WORKBENCH",
        request_id: "r",
      }),
    ),
  ).rejects.toMatchObject({ code: "JOB_TYPE_NOT_SUBMITTABLE" });
  expect(await jobCount()).toBe(before);
});

test("the object-action flag admits it with its target; the same key through POST /jobs replays it", async () => {
  const first = await viaAction({ object_id: "obj-1", value: 2 }, { idempotency_key: "act-1" });
  expect(first.replayed).toBe(false);
  expect(first.job).toMatchObject({
    type: "fixture.object_action",
    target_kind: "ALBUM",
    target_id: "obj-1",
    target_action: "allocate",
    basis: { object_id: "obj-1" },
  });
  // A replay only answers the accepted Job: nothing new, no object check bypassed.
  const replay = await action({ object_id: "obj-1", value: 2 }, { idempotency_key: "act-1" });
  expect(replay).toMatchObject({ replayed: true, job: { id: first.job.id } });
  await expect(action({ object_id: "obj-1", value: 3 }, { idempotency_key: "act-1" })).rejects.toMatchObject({
    code: "IDEMPOTENCY_KEY_CONFLICT",
  });
});

test("the flag is only for object-action types with a target (a wiring bug otherwise)", async () => {
  await expect(
    submit(parts.engine, parts.database, "fixture.ok", { value: 1 }, { via_object_action: true, target: TARGET }),
  ).rejects.toThrow(/object-action type/);
  await expect(action({ object_id: "obj-1", value: 1 }, { via_object_action: true })).rejects.toThrow(
    /object-action type/,
  );
});

test("the precheck runs before the type's hook and refuses the admission; nothing is written", async () => {
  const before = await jobCount();
  const refusing = precheck(true);
  // The hook would refuse too (FIXTURE_BROKEN): the precheck's code wins because it runs first.
  await expect(
    viaAction({ object_id: "obj-1", value: 1, refuse: true }, { precheck: refusing.check }),
  ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  expect(refusing.calls.n).toBe(1);
  // A passing precheck lets the hook decide.
  const passing = precheck();
  await expect(
    viaAction({ object_id: "obj-1", value: 1, refuse: true }, { precheck: passing.check }),
  ).rejects.toMatchObject({ code: "FIXTURE_BROKEN" });
  expect(passing.calls.n).toBe(1);
  expect(await jobCount()).toBe(before);
});

test("the precheck runs after the replay: the same key answers the original Job without calling it", async () => {
  const passing = precheck();
  const first = await viaAction(
    { object_id: "obj-2", value: 5 },
    { idempotency_key: "act-2", precheck: passing.check },
  );
  expect(passing.calls.n).toBe(1);
  // The object changed since (the precheck would now refuse): the replay still answers with the accepted Job.
  const refusing = precheck(true);
  const replay = await viaAction(
    { object_id: "obj-2", value: 5 },
    { idempotency_key: "act-2", precheck: refusing.check },
  );
  expect(replay).toMatchObject({ replayed: true, job: { id: first.job.id } });
  expect(refusing.calls.n).toBe(0);
});

test("validate_only goes through the precheck (the key is ignored, so it always runs) and writes nothing", async () => {
  const before = await jobCount();
  const passing = precheck();
  const request = {
    game_id: "example",
    type: "fixture.object_action",
    params: { object_id: "obj-1", value: 1 },
    source: "WORKBENCH",
    request_id: "r",
    idempotency_key: "act-1",
    via_object_action: true,
    target: TARGET,
  } as const;
  await parts.database.transaction((tx) => parts.engine.validate(tx, { ...request, precheck: passing.check }));
  expect(passing.calls.n).toBe(1);
  const refusing = precheck(true);
  await expect(
    parts.database.transaction((tx) => parts.engine.validate(tx, { ...request, precheck: refusing.check })),
  ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  expect(await jobCount()).toBe(before);
});
