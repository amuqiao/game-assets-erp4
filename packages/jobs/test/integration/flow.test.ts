import { connOf } from "@erp4/platform/connection";
import type { FlowNode } from "@erp4/sdk";
import { createTestDatabase, type TestDatabase } from "@erp4/testkit";
import {
  applyJobsSchema,
  createFixtureEngine,
  type EngineParts,
  readJob,
  submit,
  waitForJob,
} from "@erp4/testkit/jobs";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, test } from "vitest";

const leafFlow: FlowNode[] = [{ key: "leaf", title: "执行原生任务", kind: "JOB", after: [] }];
const parentFlow: readonly FlowNode[] = [
  { key: "children", title: "调用子任务", kind: "CHILD", child_types: ["fixture.ok"], after: [] },
];
let database: TestDatabase;
let parts: EngineParts;
beforeAll(async () => {
  database = await createTestDatabase();
  await applyJobsSchema(database.url);
  parts = createFixtureEngine({
    databaseUrl: database.url,
    types: (types) =>
      types.map((type) =>
        type.type === "fixture.ok"
          ? { ...type, flow: leafFlow }
          : type.type === "fixture.parent"
            ? { ...type, flow: parentFlow }
            : type,
      ),
  });
  await parts.engine.launchWorker();
});
afterAll(async () => {
  await parts.engine.shutdown();
  await parts.probe.close();
  await parts.database.close();
  await database.drop();
});

test("native admission freezes its declaration and idempotent replay keeps the original snapshot", async () => {
  const first = await submit(
    parts.engine,
    parts.database,
    "fixture.ok",
    { value: 1 },
    {
      idempotency_key: "flow",
      basis: { flow: parentFlow, rules: "unchanged" },
    },
  );
  const original = leafFlow.map((node) => ({ ...node }));
  leafFlow.splice(0, 1, { key: "leaf", title: "后来的名称", kind: "JOB", after: [] });
  try {
    const replay = await submit(parts.engine, parts.database, "fixture.ok", { value: 1 }, { idempotency_key: "flow" });
    expect(replay.replayed).toBe(true);
    expect((await readJob(parts.engine, parts.database, first.job.id)).basis).toMatchObject({
      rules: "unchanged",
      flow: original,
    });
  } finally {
    leafFlow.splice(0, 1, ...original);
  }
});

test("child flow belongs to its own type while ordinary inherited basis stays intact", async () => {
  const { job } = await submit(
    parts.engine,
    parts.database,
    "fixture.parent",
    {
      children: [
        { key: "declared", type: "fixture.ok", params: { value: 2 }, required: true },
        { key: "undeclared", type: "fixture.hooked", params: { value: 3 }, required: true },
      ],
    },
    { basis: { rules: "retained" } },
  );
  const done = await waitForJob(parts.engine, parts.database, job.id, "SUCCEEDED");
  expect(done.basis.flow).toEqual(parentFlow);
  const rows = await parts.database.transaction(async (tx) => {
    const children = await connOf(tx).db.execute<{ id: string; call_key: string }>(
      sql`SELECT id, call_key FROM jobs.jobs WHERE parent_job_id = ${job.id}`,
    );
    return Promise.all(
      children.rows.map(async (row) => ({ key: row.call_key, job: await parts.engine.readJob(tx, row.id) })),
    );
  });
  expect(rows.find((row) => row.key === "declared")?.job?.basis).toMatchObject({ flow: leafFlow, rules: "retained" });
  const undeclared = rows.find((row) => row.key === "undeclared")?.job;
  expect(undeclared?.basis).toHaveProperty("rules", "retained");
  expect(undeclared?.basis).not.toHaveProperty("flow");
});
