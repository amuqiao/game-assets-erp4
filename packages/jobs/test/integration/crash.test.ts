// Crash recovery (ADR-0014 §4): a worker killed mid-step is replaced; DBOS recovers the workflow from its checkpoints —
// finished steps are not redone, the interrupted step runs again from its start. The worker runs in a child process so
// it can really be killed; this process only admits and reads.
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

test("after a crash, completed steps are not redone and the interrupted step runs again", async () => {
  const first = await startWorkerProcess(testDb.url, { storage: parts.storageOptions });
  const { job } = await submit(parts.engine, parts.database, "fixture.steps", { gate: "crash" });
  await waitUntil(async () => (await parts.probe.count(job.id, "b-start")) === 1, 30_000, "step b started");
  await first.crash();

  const second = await startWorkerProcess(testDb.url, { storage: parts.storageOptions });
  try {
    await waitUntil(async () => (await parts.probe.count(job.id, "b-start")) === 2, 30_000, "step b restarted");
    await parts.probe.openGate("crash");
    await waitForJob(parts.engine, parts.database, job.id, "SUCCEEDED", 30_000);
  } finally {
    await second.stop();
  }
  const kinds = (await parts.probe.events(job.id)).map((e) => e.kind);
  expect(kinds).toEqual(["a", "b-start", "b-start", "b-end", "c"]);
  const view = await parts.database.transaction((tx) => parts.engine.readJob(tx, job.id));
  expect(view).toMatchObject({ state: "SUCCEEDED", attempt: 1, result: { done: true } });
});

test("recovered by a worker running changed code: JOB_BASIS_CHANGED (not JOB_LOST), and no step runs again", async () => {
  const first = await startWorkerProcess(testDb.url, { storage: parts.storageOptions });
  const { job } = await submit(parts.engine, parts.database, "fixture.steps", { gate: "crash-changed" });
  await waitUntil(async () => (await parts.probe.count(job.id, "b-start")) === 1, 30_000, "step b started");
  await first.crash();

  const second = await startWorkerProcess(testDb.url, { storage: parts.storageOptions, codeVersion: "next-release" });
  try {
    const failed = await waitForJob(parts.engine, parts.database, job.id, "FAILED", 30_000);
    expect(failed.failure).toMatchObject({ code: "JOB_BASIS_CHANGED", retryable: false });
  } finally {
    await second.stop();
  }
  expect((await parts.probe.events(job.id)).map((e) => e.kind)).toEqual(["a", "b-start"]);
});

test("a leaf step killed after writing its files runs again, replaces the objects and registers them once", async () => {
  const first = await startWorkerProcess(testDb.url, { storage: parts.storageOptions });
  const files = [{ name: "导出.zip", media_type: "application/zip", text: "zip" }];
  const { job } = await submit(parts.engine, parts.database, "fixture.files", { files, gate: "crash-files" });
  await waitUntil(
    async () =>
      (await parts.storage.list(`exports/${job.id}/`)).length === 1 &&
      (await parts.probe.count(job.id, "files-start")) === 1,
    30_000,
    "file written",
  );
  await first.crash();

  const second = await startWorkerProcess(testDb.url, { storage: parts.storageOptions });
  try {
    await waitUntil(async () => (await parts.probe.count(job.id, "files-start")) === 2, 30_000, "step restarted");
    await parts.probe.openGate("crash-files");
    const done = await waitForJob(parts.engine, parts.database, job.id, "SUCCEEDED", 30_000);
    expect(done.result).toMatchObject({ count: 1, files: [{ name: "导出.zip", size_bytes: 5 }] });
  } finally {
    await second.stop();
  }
  // The re-run wrote the same key again: one object, the second execution's bytes.
  expect((await parts.storage.list(`exports/${job.id}/`)).map((o) => o.key)).toEqual([`exports/${job.id}/导出.zip`]);
  const bytes = await parts.storage.readBytes(`exports/${job.id}/导出.zip`);
  expect(new TextDecoder().decode(bytes ?? new Uint8Array())).toBe("zip#2");
});
