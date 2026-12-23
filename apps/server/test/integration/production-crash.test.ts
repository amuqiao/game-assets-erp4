// Crash recovery of a production (ADR-0014 §4, ADR-0018 §1): the worker dies after the step wrote and registered the
// files, while the success transaction is still waiting (the test holds the product's ladder row). The next worker
// recovers the Job: the step is not redone, the success transaction runs once, and every written file is in the
// ledger (nothing orphaned), now referenced by the one item created.

import { spawn } from "node:child_process";
import { Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import type { JobView } from "@erp4/jobs";
import { migrateEngine } from "@erp4/jobs";
import {
  blobKey,
  createAudit,
  createDatabase,
  createLogger,
  createS3Storage,
  type Database,
  runInContext,
  type S3Storage,
  type S3StorageOptions,
} from "@erp4/platform";
import { createTestDatabase, migrateDatabase, type TestDatabase, testServices, uniqueBucketName } from "@erp4/testkit";
import { waitUntil } from "@erp4/testkit/jobs";
import pg from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";
import { assembleHost, createAudioSends, createFakeMatcher, createImageSends, type Host } from "../../host/index.ts";
import { syncGradeLadders, syncProducts } from "../../host/process.ts";

const ENTRY = fileURLToPath(new URL("./host-worker-process.ts", import.meta.url));

let testDb: TestDatabase;
let database: Database;
let storage: S3Storage;
let s3: S3StorageOptions;
let host: Host;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await migrateDatabase(testDb.url);
  await migrateEngine(testDb.url);
  s3 = { ...testServices().s3, forcePathStyle: true, bucket: uniqueBucketName() };
  storage = createS3Storage(s3);
  await storage.ensureBucket();
  database = createDatabase({ url: testDb.url, poolMax: 8, logger: createLogger({ level: "fatal" }) });
  const logger = createLogger({ level: "error", destination: new Writable({ write: (_c, _e, done) => done() }) });
  host = assembleHost({
    platform: { database, storage, audit: createAudit(), logger },
    settings: {
      jobs: { compute_threads: 1 },
      production: {},
      items: { import_max_bytes: 1024 * 1024 },
      images: {},
      audio: {},
    },
    engine: { databaseUrl: testDb.url, computeThreads: 1, applicationName: "erp4-test" },
    images: { openai: null, sends: createImageSends(), matcher: createFakeMatcher() },
    audio: { gemini: null, sends: createAudioSends() },
    texts: { openai: null },
  });
  await host.engine.connect();
  await syncProducts(host, { database, logger } as Parameters<typeof syncProducts>[1]);
  await syncGradeLadders(host, { database, logger } as Parameters<typeof syncGradeLadders>[1], { regrade: true });
});

afterAll(async () => {
  await host?.engine.shutdown();
  storage?.close();
  await database?.close();
  await testDb?.drop();
});

function startWorker(): Promise<{ crash(): Promise<void>; stop(): Promise<void> }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [ENTRY, testDb.url, JSON.stringify(s3)], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    const exited = new Promise<void>((done) => child.once("exit", () => done()));
    const timer = setTimeout(() => reject(new Error("host worker did not get ready")), 60_000);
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

const rows = async <T>(text: string, values: unknown[] = []) => (await database.pool.query(text, values)).rows as T[];

const readJob = async (id: string) => (await database.transaction((tx) => host.engine.readJob(tx, id))) as JobView;

test("a worker dying before the success transaction commits leaves registered files and creates the items once", async () => {
  const holder = new pg.Client({ connectionString: testDb.url });
  // Outside any transaction: pg_stat_activity is a snapshot per transaction.
  const monitor = new pg.Client({ connectionString: testDb.url });
  await Promise.all([holder.connect(), monitor.connect()]);
  const waiting = async () =>
    (
      await monitor.query(
        "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
      )
    ).rows[0].n as number;
  try {
    await holder.query("BEGIN");
    await holder.query(
      "SELECT 1 FROM items.grade_ladders WHERE game_id = 'example' AND product_id = 'note' FOR UPDATE",
    );
    const first = await startWorker();
    const { job } = await runInContext({ request_id: "crash", source: "CLI", game_id: "example" }, () =>
      database.transaction((tx) =>
        host.engine.admit(tx, {
          game_id: "example",
          type: "example.notes_write",
          params: { title: "崩", lines: 2 },
          source: "CLI",
          request_id: "crash",
        }),
      ),
    );
    // The step wrote its file; the success transaction waits for the ladder row.
    await waitUntil(async () => (await waiting()) === 1, 30_000, "success transaction blocked");
    const ledger = await rows<{ sha256: string; unreferenced_since: Date | null }>(
      "SELECT sha256, unreferenced_since FROM items.blobs",
    );
    expect(ledger).toHaveLength(1);
    const sha = ledger[0]?.sha256 as string;
    expect(ledger[0]?.unreferenced_since).not.toBeNull();
    expect(await storage.readBytes(blobKey(sha))).not.toBeNull();
    await first.crash();
    // A backend waiting on a lock notices its client is gone only when it next talks to it; drop it as the server's TCP
    // keepalive would.
    await monitor.query(
      "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
    );
    await waitUntil(async () => (await waiting()) === 0, 30_000, "the dead worker's transaction is gone");
    expect((await readJob(job.id)).state).toBe("RUNNING");

    const second = await startWorker();
    try {
      await waitUntil(async () => (await waiting()) === 1, 30_000, "the recovered success transaction blocked");
      await holder.query("COMMIT");
      await waitUntil(async () => (await readJob(job.id)).state === "SUCCEEDED", 30_000, "recovered Job succeeded");
    } finally {
      await second.stop();
    }
    const view = await readJob(job.id);
    expect(view).toMatchObject({ attempt: 1, outputs: { count: 1 } });
    const items = await rows<{ id: string; content_sha256: string }>(
      "SELECT id, content_sha256 FROM items.items WHERE producer_job_id = $1",
      [job.id],
    );
    expect(items).toHaveLength(1);
    expect(items[0]?.content_sha256).toBe(sha);
    // Every file in the ledger; the one written is referenced now.
    expect(await rows("SELECT sha256, unreferenced_since FROM items.blobs")).toEqual([
      { sha256: sha, unreferenced_since: null },
    ]);
  } finally {
    await Promise.all([holder.end(), monitor.end()]);
  }
});
