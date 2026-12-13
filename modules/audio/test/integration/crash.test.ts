// Crash windows of a send (ADR-0042 §7, ADR-0019 §3), with the worker in a child process killed (SIGKILL) at each window and a new
// worker (another boot id) recovering the workflows. Each run buys under one root, one clip after another: the crashed
// call, then a sibling that shows whether the root's breaker tripped.
//   step 2 (provider call in flight)        → UNKNOWN + COST_UNKNOWN, cost PENDING; the sibling is halted.
//   step 3 (receipt recorded, no objects)   → AUDIO_LOST, cost confirmed once; the sibling still buys.
//   step 4 (objects written, not RECEIVED)  → taken over without buying or charging again.
//   step 5 (RECEIVED, success not written)  → delivered from the ledger without buying or charging again.
import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import type { S3StorageOptions } from "@erp4/platform";
import { createTestDatabase, type TestDatabase } from "@erp4/testkit";
import { applyJobsSchema, asClient, submit, testStorageOptions, waitForJob, waitUntil } from "@erp4/testkit/jobs";
import pg from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";
import { type AudioHarness, createAudioHarness, PAID, PROVIDER_LOG } from "./harness.ts";

const ENTRY = fileURLToPath(new URL("./worker-process.ts", import.meta.url));

interface Worker {
  crash(): Promise<void>;
  stop(): Promise<void>;
}

function startWorker(databaseUrl: string, storage: S3StorageOptions, bootId: string): Promise<Worker> {
  const child: ChildProcess = spawn(process.execPath, [ENTRY, databaseUrl, JSON.stringify({ storage, bootId })], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exited = new Promise<void>((done) => child.once("exit", () => done()));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("worker process did not get ready")), 60_000);
    child.once("error", reject);
    child.stdout?.on("data", (chunk: Buffer) => {
      if (!chunk.toString().includes("READY")) return;
      clearTimeout(timer);
      const kill = async (signal: NodeJS.Signals) => {
        if (child.exitCode === null && child.signalCode === null) child.kill(signal);
        await exited;
      };
      resolve({ crash: () => kill("SIGKILL"), stop: () => kill("SIGTERM") });
    });
  });
}

let testDb: TestDatabase;
let storage: S3StorageOptions;
let h: AudioHarness;
let sql: pg.Pool;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await applyJobsSchema(testDb.url);
  storage = testStorageOptions();
  // This process only admits and reads (a DBOS client); the workers run in child processes.
  h = createAudioHarness({ databaseUrl: testDb.url, storage });
  await h.storage.ensureBucket();
  await h.engine.connect();
  sql = new pg.Pool({ connectionString: testDb.url, max: 2 });
  await asClient(() =>
    h.database.transaction(async (tx) => {
      const current = await h.parts.useCases.readSettings(tx, "example");
      const pair = { provider: "FAKE", default_model: "fake-audio" } as const;
      await h.parts.useCases.updateSettings(tx, "example", current.etag, { sfx: pair, music: pair, voice: pair });
    }),
  );
});

afterAll(async () => {
  await sql?.end();
  await h?.close();
  await testDb?.drop();
});

const providerCalls = async (prompt: string) =>
  (await h.probe.events(PROVIDER_LOG)).filter((e) => e.kind === `provider:${prompt}`).length;
const children = async (rootId: string) =>
  (
    await sql.query<{ id: string }>("SELECT id FROM jobs.jobs WHERE parent_job_id = $1 ORDER BY call_key", [rootId])
  ).rows.map((r) => r.id);
const callOf = async (jobId: string) =>
  (
    await sql.query<{ state: string; sha256: string | null }>(
      "SELECT state, sha256 FROM audio.calls WHERE job_id = $1",
      [jobId],
    )
  ).rows[0];
const costs = async (jobId: string) =>
  (await h.database.transaction((tx) => h.engine.readAttempts(tx, jobId))).map((a) => a.cost);

/**
 * Starts a worker, buys `[prompt, sibling]` under one root, waits until the first call reached the window (`seen`),
 * kills the worker, starts another one and waits for the root to finish. Returns the root's outcomes and the first
 * child's id.
 */
async function crashAt(
  prompt: string,
  sibling: string,
  arm: string | null,
  seen: (child: string) => Promise<boolean>,
): Promise<{ outcomes: string[]; child: string }> {
  const crashed = randomUUID();
  if (arm !== null) await h.probe.openGate(`arm:${arm}:${crashed}`);
  const first = await startWorker(testDb.url, storage, crashed);
  const rootId = (await submit(h.engine, h.database, "fixture.buy", { prompts: [prompt, sibling], sequential: true }))
    .job.id;
  await waitUntil(async () => (await children(rootId)).length === 1, 30_000, "the first child was submitted");
  const [child] = (await children(rootId)) as [string];
  await waitUntil(() => seen(child), 30_000, `the call reached the window (${arm ?? "provider"})`);
  await first.crash();
  const second = await startWorker(testDb.url, storage, randomUUID());
  try {
    const done = await waitForJob(h.engine, h.database, rootId, "SUCCEEDED", 60_000);
    return { outcomes: (done.result as { outcomes: string[] }).outcomes, child };
  } finally {
    await second.stop();
  }
}

// 放宽超时的理由（ADR-0037 §1）：杀 worker 进程后等第二个 worker 启动并接管（含 30 秒级等待窗口），超出 integration 默认的 60 秒。
test("step 2: the sender died during the provider call → UNKNOWN, cost PENDING, the root's breaker trips", {
  timeout: 180_000,
}, async () => {
  const { outcomes, child } = await crashAt(
    "hold:w2",
    "paid:after-w2",
    null,
    async () => (await providerCalls("hold:w2")) === 1,
  );
  expect(outcomes).toEqual(["FAILED:COST_UNKNOWN", "FAILED:AUDIO_PURCHASE_HALTED"]);
  expect(await callOf(child)).toEqual({ state: "UNKNOWN", sha256: null });
  expect((await costs(child)).map((c) => c?.status)).toEqual(["PENDING"]);
  expect(await providerCalls("hold:w2")).toBe(1);
  expect(await providerCalls("paid:after-w2")).toBe(0);
});

// 放宽超时的理由（ADR-0037 §1）：杀 worker 进程后等第二个 worker 启动并接管（含 30 秒级等待窗口），超出 integration 默认的 60 秒。
test("step 3: receipt recorded, objects never written → AUDIO_LOST, charged once, no breaker", {
  timeout: 180_000,
}, async () => {
  const { outcomes, child } = await crashAt(
    "paid:w3",
    "paid:after-w3",
    "receipt-recorded",
    async (id) => (await h.probe.count(id, "at:receipt-recorded")) === 1,
  );
  expect(outcomes).toEqual(["FAILED:AUDIO_LOST", "ok"]);
  expect((await callOf(child))?.state).toBe("SENDING");
  expect((await callOf(child))?.sha256).toMatch(/^[0-9a-f]{64}$/);
  expect(await costs(child)).toEqual([PAID]);
  expect(await providerCalls("paid:w3")).toBe(1);
  expect(await providerCalls("paid:after-w3")).toBe(1);
});

// 放宽超时的理由（ADR-0037 §1）：杀 worker 进程后等第二个 worker 启动并接管（含 30 秒级等待窗口），超出 integration 默认的 60 秒。
test("step 4: objects written, not yet RECEIVED → taken over, bought and charged once", {
  timeout: 180_000,
}, async () => {
  const { outcomes, child } = await crashAt(
    "paid:w4",
    "paid:after-w4",
    "objects-written",
    async (id) => (await h.probe.count(id, "at:objects-written")) === 1,
  );
  expect(outcomes).toEqual(["ok", "ok"]);
  expect((await callOf(child))?.state).toBe("RECORDED");
  expect(await costs(child)).toEqual([PAID]);
  expect(await providerCalls("paid:w4")).toBe(1);
});

// 放宽超时的理由（ADR-0037 §1）：杀 worker 进程后等第二个 worker 启动并接管（含 30 秒级等待窗口），超出 integration 默认的 60 秒。
test("step 5: RECEIVED, success not written → delivered from the ledger, bought and charged once", {
  timeout: 180_000,
}, async () => {
  const { outcomes, child } = await crashAt(
    "paid:w5",
    "paid:after-w5",
    "evidence-created",
    async (id) => (await h.probe.count(id, "at:evidence-created")) === 1,
  );
  expect(outcomes).toEqual(["ok", "ok"]);
  expect((await callOf(child))?.state).toBe("RECORDED");
  expect((await sql.query("SELECT 1 FROM audio.evidence WHERE job_id = $1", [child])).rowCount).toBe(1);
  expect(await costs(child)).toEqual([PAID]);
  expect(await providerCalls("paid:w5")).toBe(1);
});
