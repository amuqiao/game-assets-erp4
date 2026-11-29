// The export's ZIP packing on the thread pool (ADR-0026 §5, ADR-0014 §4) with the real engine, worker and thread
// pool on PostgreSQL + MinIO; the album rows are real, the items service is a stand-in (module tests cannot assemble
// another module). Covered: cancel aborts a running packing and nothing is written; the same revision exported twice
// gives the same bytes, and packing on a thread started in another time zone gives them too; small pooled Buffers and
// two entries sharing one buffer move without DataCloneError, the moved copies are detached while the caller's bytes
// stay intact; a game exporter's files are packed on the pool as well; a rough memory peak of an export near the
// 512 MB bound (logged, not asserted).
import { createHash, randomFillSync, randomUUID } from "node:crypto";
import { Worker } from "node:worker_threads";
import { createJobEngine, JOBS_ERRORS, type JobEngine, type JobView } from "@erp4/jobs";
import type { SnapshotItem } from "@erp4/mod-items";
import {
  type BlobRef,
  createDatabase,
  createErrorRegistry,
  createLogger,
  createS3Storage,
  type Database,
  defineErrors,
  type FrozenRegistry,
  PLATFORM_ERRORS,
  runInContext,
  type S3Storage,
} from "@erp4/platform";
import type { ExporterDeclaration, GameDeclaration } from "@erp4/sdk";
import { createTestDatabase, migrateDatabase, type TestDatabase } from "@erp4/testkit";
import { recordingAudit, testStorageOptions, waitForJob, waitUntil } from "@erp4/testkit/jobs";
import { unzipSync } from "fflate";
import pg from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { AlbumsDeps } from "../../application/deps.ts";
import { EXPORT_JOB_TYPE, type PackEntry } from "../../application/export.ts";
import { ALBUMS_ERRORS } from "../../contract/errors.ts";
import { albumStore } from "../../infrastructure/album-store.ts";
import type { ZipEntry, ZipTaskInput } from "../../infrastructure/zip.ts";
import { type ComputeRun, zipInPool, zipTaskInput } from "../../infrastructure/zip-pool.ts";
import { albumsJobTypes } from "../../interface/jobs.ts";

const GAME = "g";
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** The stand-in items service: snapshot rows and their bytes by digest (`read` may build fresh bytes per call). */
const items = new Map<string, SnapshotItem>();
const blobs = new Map<string, () => Uint8Array>();

function addItem(mediaType: string, read: () => Uint8Array, digest = sha(read()), size = read().byteLength): string {
  const id = randomUUID();
  const content: BlobRef = { sha256: digest, size_bytes: size, media_type: mediaType };
  items.set(id, {
    id,
    product_id: "card",
    title: `件 ${items.size + 1}`,
    grade: "starter",
    recommended: false,
    attributes: {},
    content,
    deleted_at: null,
  });
  blobs.set(digest, read);
  return id;
}

const itemsService = {
  snapshotItems: async (_tx: unknown, _game: string, ids: readonly string[]) =>
    ids.flatMap((id) => (items.has(id) ? [items.get(id) as SnapshotItem] : [])),
  directSources: async () => [],
  readBlob: async (file: BlobRef) => blobs.get(file.sha256)?.() ?? null,
};

/** A game exporter whose files are small pooled Buffers, two of them sharing one buffer. */
const shared = new TextEncoder().encode("same bytes twice");
const filesExporter: ExporterDeclaration = {
  format: "g.files",
  title: "文件",
  description: "输出三个小文件",
  export: (snapshot) => ({
    files: [
      { name: "count.txt", media_type: "text/plain", bytes: Buffer.from(String(snapshot.slots[0]?.cells.length)) },
      { name: "a.txt", media_type: "text/plain", bytes: shared },
      { name: "b.txt", media_type: "text/plain", bytes: shared },
    ],
  }),
};
const game = { id: GAME, exporters: [filesExporter] } as unknown as GameDeclaration;

/** ITEM_CONTENT_MISSING is the items module's code; its registry is not reachable from here, so it is restated. */
const ITEM_ERRORS = defineErrors([
  { code: "ITEM_CONTENT_MISSING", status: 404, title: "原件不存在", retryable: false },
]);

/**
 * Every pool call the export makes: its entries (unless `recordEntries` is off: the memory test must not hold them),
 * its input (to look at the moved copies) and how it ended.
 */
let recordEntries = true;
interface PackCall {
  readonly entries?: readonly ZipEntry[];
  readonly inputs: ZipTaskInput[];
  outcome?: "ok" | "aborted";
}
const packs: PackCall[] = [];
const zip = (compute: ComputeRun, entries: readonly PackEntry[]) => {
  const call: PackCall = recordEntries ? { entries, inputs: [] } : { inputs: [] };
  packs.push(call);
  const recorded: ComputeRun = (task, input) => {
    call.inputs.push(input as ZipTaskInput);
    return compute(task, input);
  };
  return zipInPool(recorded, entries).then(
    (bytes) => {
      call.outcome = "ok";
      return bytes;
    },
    (error: unknown) => {
      call.outcome = "aborted";
      throw error;
    },
  );
};

let testDb: TestDatabase;
let database: Database;
let storage: S3Storage;
let engine: JobEngine;
let sql: pg.Client;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await migrateDatabase(testDb.url);
  database = createDatabase({ url: testDb.url, poolMax: 10 });
  storage = createS3Storage(testStorageOptions());
  await storage.ensureBucket();
  sql = new pg.Client({ connectionString: testDb.url });
  await sql.connect();
  const registry = { game: (id: string) => (id === GAME ? game : undefined), errors: undefined };
  const deps = {
    store: albumStore(),
    items: itemsService,
    registry: registry as unknown as FrozenRegistry,
  } as unknown as AlbumsDeps;
  engine = createJobEngine({
    database,
    databaseUrl: testDb.url,
    logger: createLogger({ level: "error" }),
    audit: recordingAudit(),
    storage,
    applicationName: "erp4-test",
    queuePollingMs: 50,
    computeThreads: 2,
  });
  const { types, queues } = albumsJobTypes({ deps, database, zip });
  engine.register({ types, queues });
  engine.freeze(createErrorRegistry([...PLATFORM_ERRORS, ...JOBS_ERRORS, ...ALBUMS_ERRORS, ...ITEM_ERRORS]));
  await engine.launchWorker();
});

afterAll(async () => {
  await engine?.shutdown();
  await sql?.end();
  await database?.close();
  storage?.close();
  await testDb?.drop();
});

/** A published album (revision 1) of one slot holding `itemIds` in order. */
async function publishedAlbum(itemIds: readonly string[]): Promise<string> {
  const album = randomUUID();
  const slot = randomUUID();
  await sql.query(
    `INSERT INTO albums.albums (id, game_id, name, state, revision, published_at, created_at, updated_at)
     VALUES ($1, $2, '导出册', 'PUBLISHED', 1, now(), now(), now())`,
    [album, GAME],
  );
  await sql.query(`INSERT INTO albums.slots (id, album_id, name, position) VALUES ($1, $2, '位', 0)`, [slot, album]);
  for (const [ordinal, itemId] of itemIds.entries())
    await sql.query(
      `INSERT INTO albums.cells (id, album_id, slot_id, product_id, item_id, ordinal) VALUES ($1, $2, $3, 'card', $4, $5)`,
      [randomUUID(), album, slot, itemId, ordinal],
    );
  return album;
}

async function submitExport(albumId: string, format: string) {
  return runInContext({ request_id: "it-export", source: "CLI" }, () =>
    database.transaction((tx) =>
      engine.admit(tx, {
        game_id: GAME,
        type: EXPORT_JOB_TYPE,
        params: { album_id: albumId, format },
        source: "CLI",
        request_id: "it-export",
        target: { kind: "ALBUM", id: albumId, action: "export" },
        via_object_action: true,
      }),
    ),
  );
}

const ended = ["SUCCEEDED", "FAILED", "CANCELED"] as const;

async function exportAlbum(albumId: string, format = "zip", timeoutMs = 20_000) {
  const { job } = await submitExport(albumId, format);
  const done = await waitForJob(engine, database, job.id, ended, timeoutMs);
  expect(done.state, JSON.stringify(done.failure)).toBe("SUCCEEDED");
  return done;
}

async function zipOf(job: JobView): Promise<Uint8Array> {
  const name = (job.result as { files: { name: string }[] }).files[0]?.name as string;
  const bytes = await storage.readBytes(`exports/${job.id}/${name}`);
  if (bytes === null) throw new Error(`Job ${job.id} has no file ${name}`);
  return bytes;
}

/**
 * Packs on a plain thread started in `zone`; returns the ZIP and the thread's local hour of 2020-01-01T00:00Z. The
 * zone is process-wide (ICU): a thread takes the one set when it starts and keeps it, so TZ is switched around the
 * thread's whole life and restored after it exits.
 */
async function packInZone(entries: readonly ZipEntry[], zone: string): Promise<{ zip: Uint8Array; hour: number }> {
  const previous = process.env.TZ;
  process.env.TZ = zone;
  try {
    const worker = new Worker(new URL("./fixtures/zip-thread.ts", import.meta.url), {
      workerData: zipTaskInput(entries),
    });
    const exited = new Promise((resolve) => worker.once("exit", resolve));
    const message = await new Promise<{ zip: Uint8Array; hour: number }>((resolve, reject) => {
      worker.once("message", resolve);
      worker.once("error", reject);
    });
    await exited;
    return message;
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
}

test("small pooled Buffers and two entries sharing one buffer move to the thread; the caller's bytes stay intact", async () => {
  // Each read hands out the same objects: one small Buffer from Node's shared pool, one buffer behind two items.
  const pooled = Buffer.from("tiny original");
  const twice = new TextEncoder().encode("one buffer, two items");
  const one = addItem("text/plain", () => pooled);
  const a = addItem("image/png", () => twice);
  const b = addItem("image/png", () => twice, sha(twice), twice.byteLength);
  const album = await publishedAlbum([one, a, b]);
  const before = packs.length;
  const job = await exportAlbum(album);
  const call = packs[before] as PackCall;
  expect(call.outcome).toBe("ok");
  // The thread got exact-length copies, moved (detached here), and the main thread never reads them again.
  const moved = (call.inputs[0] as ZipTaskInput).entries;
  expect(moved.map((e) => e.bytes.byteLength)).toEqual(moved.map(() => 0));
  expect(pooled.buffer.byteLength).toBeGreaterThan(pooled.byteLength);
  expect(pooled.toString()).toBe("tiny original");
  expect(new TextDecoder().decode(twice)).toBe("one buffer, two items");
  // The ZIP holds every entry intact.
  const unpacked = unzipSync(await zipOf(job));
  expect(Buffer.from(unpacked[`items/${one}.txt`] as Uint8Array).toString()).toBe("tiny original");
  expect(new TextDecoder().decode(unpacked[`items/${a}.png`])).toBe("one buffer, two items");
  expect(new TextDecoder().decode(unpacked[`items/${b}.png`])).toBe("one buffer, two items");
});

test("the same revision exported twice gives the same bytes, and a thread in another time zone packs them too", async () => {
  const random = new Uint8Array(4096);
  randomFillSync(random);
  const album = await publishedAlbum([
    addItem("text/plain", () => new TextEncoder().encode("hello hello hello")),
    addItem("image/png", () => random),
  ]);
  const before = packs.length;
  const first = await zipOf(await exportAlbum(album));
  const second = await zipOf(await exportAlbum(album));
  expect(Buffer.from(first).equals(Buffer.from(second))).toBe(true);
  // The pool's threads run in the test zone (Asia/Shanghai); the same entries packed on threads started in UTC and in
  // America/Los_Angeles give the same bytes.
  const entries = (packs[before] as PackCall).entries ?? [];
  const utc = await packInZone(entries, "UTC");
  const la = await packInZone(entries, "America/Los_Angeles");
  expect(new Date(Date.UTC(2020, 0, 1)).getHours()).toBe(8);
  expect([utc.hour, la.hour]).toEqual([0, 16]);
  expect(Buffer.from(utc.zip).equals(Buffer.from(first))).toBe(true);
  expect(Buffer.from(la.zip).equals(Buffer.from(first))).toBe(true);
});

test("a game exporter runs in the leaf step and its files are packed on the pool", async () => {
  const album = await publishedAlbum([addItem("text/plain", () => Buffer.from("x"))]);
  const before = packs.length;
  const job = await exportAlbum(album, "g.files");
  expect((packs[before] as PackCall).outcome).toBe("ok");
  const unpacked = unzipSync(await zipOf(job));
  expect(Object.keys(unpacked)).toEqual(["a.txt", "b.txt", "count.txt"]);
  expect(new TextDecoder().decode(unpacked["b.txt"])).toBe("same bytes twice");
  expect(new TextDecoder().decode(unpacked["count.txt"])).toBe("1");
  expect(new TextDecoder().decode(shared)).toBe("same bytes twice");
});

test("cancel aborts a running packing: the thread stops, the Job is CANCELED and no file is written", async () => {
  // 192 MB of random bytes deflated at level 6 take seconds on one thread.
  const big = new Uint8Array(192 * 1024 * 1024);
  randomFillSync(big);
  const album = await publishedAlbum([addItem("text/plain", () => big)]);
  const before = packs.length;
  const { job } = await submitExport(album, "zip");
  await waitUntil(() => (packs[before]?.inputs.length ?? 0) > 0, 20_000, "packing started");
  const started = Date.now();
  await engine.cancel(job.id);
  const done = await waitForJob(engine, database, job.id, ended);
  expect(done.state).toBe("CANCELED");
  await waitUntil(() => packs[before]?.outcome !== undefined, 5_000, "packing settled");
  expect(packs[before]?.outcome).toBe("aborted");
  expect(Date.now() - started).toBeLessThan(5_000);
  expect(done.result).toBeNull();
  expect(await storage.list(`exports/${job.id}/`)).toEqual([]);
  // The pool replaced the terminated thread: the next export packs normally.
  await exportAlbum(await publishedAlbum([addItem("text/plain", () => Buffer.from("after cancel"))]));
});

test("rough memory peak of an export near the 512 MB bound (recorded, not asserted)", async () => {
  // 8 distinct originals of 62 MiB (496 MiB in all, under 512 MiB), stored (level 0); each read builds fresh bytes,
  // as reading from object storage would.
  const size = 62 * 1024 * 1024;
  const ids: string[] = [];
  for (let i = 0; i < 8; i += 1) {
    const read = () => new Uint8Array(size).fill(i + 1);
    ids.push(addItem("image/png", read, sha(read()), size));
  }
  const album = await publishedAlbum(ids);
  recordEntries = false;
  const baseline = process.memoryUsage();
  let peakRss = baseline.rss;
  let peakExternal = baseline.external + baseline.arrayBuffers;
  const sampler = setInterval(() => {
    const now = process.memoryUsage();
    peakRss = Math.max(peakRss, now.rss);
    peakExternal = Math.max(peakExternal, now.external + now.arrayBuffers);
  }, 10);
  const started = Date.now();
  const job = await exportAlbum(album, "zip", 50_000);
  clearInterval(sampler);
  recordEntries = true;
  const zipBytes = (job.result as { files: { size_bytes: number }[] }).files[0]?.size_bytes as number;
  const mib = (n: number) => Math.round(n / 1024 / 1024);
  console.info(
    `[export memory] input ${mib(8 * size)} MiB, zip ${mib(zipBytes)} MiB, ${Date.now() - started} ms; ` +
      `rss baseline ${mib(baseline.rss)} MiB → peak ${mib(peakRss)} MiB (+${mib(peakRss - baseline.rss)}); ` +
      `external+arrayBuffers peak ${mib(peakExternal)} MiB; maxRSS ${mib(process.resourceUsage().maxRSS * 1024)} MiB`,
  );
});
