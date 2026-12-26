// The export on the thread pool with the real engine, worker and thread pool on PostgreSQL + MinIO (ADR-0026 §5,
// ADR-0014 §4); the album rows are real, the items service is a stand-in (module tests cannot assemble another module).
// Shared by the integration tests (`export-pool.test.ts`) and the perf layer's memory measurement. Every pool call the
// export makes is recorded: its entries (unless `recordEntries` is off: the memory measurement must not hold them), its
// input (to look at the moved copies) and how it ended.
import { createHash, randomUUID } from "node:crypto";
import { createJobEngine, DEFAULT_QUEUE, JOBS_ERRORS, type JobEngine, type JobView } from "@erp4/jobs";
import type { SnapshotItem } from "@erp4/mod-items";
import {
  type BlobRef,
  type ComputeRun,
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
  type ZipEntry,
  type ZipTaskInput,
  zipInPool,
} from "@erp4/platform";
import type { ExporterDeclaration, GameDeclaration } from "@erp4/sdk";
import { createTestDatabase, migrateDatabase, type TestDatabase } from "@erp4/testkit";
import { recordingAudit, testStorageOptions, waitForJob } from "@erp4/testkit/jobs";
import pg from "pg";
import { expect } from "vitest";
import type { AlbumsDeps } from "../../application/deps.ts";
import { EXPORT_JOB_TYPE, type PackEntry } from "../../application/export.ts";
import { ALBUMS_ERRORS } from "../../contract/errors.ts";
import { albumStore } from "../../infrastructure/album-store.ts";
import { encodeImage } from "../../infrastructure/encode-image.ts";
import { albumsJobTypes } from "../../interface/jobs.ts";

export const GAME = "g";
export const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** A game exporter whose files are small pooled Buffers, two of them sharing one buffer. */
export const shared = new TextEncoder().encode("same bytes twice");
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

/** 测试宿主只装配册模块，补齐发布与导出所用的外部产品和审核错误。 */
const ITEM_ERRORS = defineErrors([
  { code: "ITEM_NOT_APPROVED", status: 422, title: "原料尚未经过人工采用", retryable: false },
  { code: "PRODUCT_NOT_FOUND", status: 422, title: "产品不存在", retryable: false },
  { code: "PRODUCT_FROZEN", status: 422, title: "产品已冻结", retryable: false },
  { code: "ITEM_CONTENT_MISSING", status: 404, title: "原件不存在", retryable: false },
]);

export interface PackCall {
  readonly entries?: readonly ZipEntry[];
  readonly inputs: ZipTaskInput[];
  /** What the pool handed back (the ZIP), when it finished. */
  output?: unknown;
  outcome?: "ok" | "aborted";
}

export const ended = ["SUCCEEDED", "FAILED", "CANCELED"] as const;

export interface ExportHarness {
  readonly database: Database;
  readonly storage: S3Storage;
  readonly engine: JobEngine;
  readonly packs: readonly PackCall[];
  /** Whether pool calls keep their entries (off for the memory measurement). */
  recordEntries: boolean;
  /** A stand-in item whose bytes `read` gives on every read (it may build fresh bytes per call). */
  addItem(mediaType: string, read: () => Uint8Array, digest?: string, size?: number): string;
  /** A published album (revision 1) of one slot holding `itemIds` in order. */
  publishedAlbum(itemIds: readonly string[]): Promise<string>;
  submitExport(albumId: string, format: string): Promise<{ job: { id: string } }>;
  /** Exports and expects success. */
  exportAlbum(albumId: string, format?: string, timeoutMs?: number): Promise<JobView>;
  zipOf(job: JobView): Promise<Uint8Array>;
  close(): Promise<void>;
}

export async function openExportHarness(): Promise<ExportHarness> {
  const items = new Map<string, SnapshotItem>();
  const blobs = new Map<string, () => Uint8Array>();
  const itemsService = {
    snapshotItems: async (_tx: unknown, _game: string, ids: readonly string[]) =>
      ids.flatMap((id) => (items.has(id) ? [items.get(id) as SnapshotItem] : [])),
    directSources: async () => [],
    readBlob: async (file: BlobRef) => blobs.get(file.sha256)?.() ?? null,
  };
  const packs: PackCall[] = [];
  const testDb: TestDatabase = await createTestDatabase();
  await migrateDatabase(testDb.url);
  const database = createDatabase({ url: testDb.url, poolMax: 10, logger: createLogger({ level: "fatal" }) });
  const storage = createS3Storage(testStorageOptions());
  await storage.ensureBucket();
  const sql = new pg.Client({ connectionString: testDb.url });
  await sql.connect();
  const harness = { recordEntries: true } as { recordEntries: boolean };
  const zip = (compute: ComputeRun, entries: readonly PackEntry[]) => {
    const call: PackCall = harness.recordEntries ? { entries, inputs: [] } : { inputs: [] };
    packs.push(call);
    const recorded: ComputeRun = (task, input) => {
      call.inputs.push(input as ZipTaskInput);
      return compute(task, input);
    };
    return zipInPool(recorded, entries).then(
      (bytes) => {
        call.outcome = "ok";
        call.output = bytes;
        return bytes;
      },
      (error: unknown) => {
        call.outcome = "aborted";
        throw error;
      },
    );
  };
  const registry = { game: (id: string) => (id === GAME ? game : undefined), errors: undefined };
  const deps = {
    store: albumStore(),
    items: itemsService,
    registry: registry as unknown as FrozenRegistry,
  } as unknown as AlbumsDeps;
  const engine = createJobEngine({
    database,
    databaseUrl: testDb.url,
    logger: createLogger({ level: "error" }),
    audit: recordingAudit(),
    storage,
    applicationName: "erp4-test",
    queuePollingMs: 50,
    computeThreads: 2,
  });
  const { types, queues } = albumsJobTypes({ deps, database, storage, zip, encodeImage });
  // 默认队列由 jobs 模块在 host 里声明（albums.reclaim_archives 用它），这里照 host 一并登记。
  engine.register({ types, queues: [DEFAULT_QUEUE, ...queues] });
  engine.freeze(createErrorRegistry([...PLATFORM_ERRORS, ...JOBS_ERRORS, ...ALBUMS_ERRORS, ...ITEM_ERRORS]));
  await engine.launchWorker();

  const submitExport = (albumId: string, format: string) =>
    runInContext({ request_id: "it-export", source: "CLI" }, () =>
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

  return Object.assign(harness, {
    database,
    storage,
    engine,
    packs,
    addItem(mediaType: string, read: () => Uint8Array, digest = sha(read()), size = read().byteLength): string {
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
    },
    async publishedAlbum(itemIds: readonly string[]): Promise<string> {
      const album = randomUUID();
      const slot = randomUUID();
      await sql.query(
        `INSERT INTO albums.albums (id, game_id, name, exporter, state, revision, published_at, created_at, updated_at)
         VALUES ($1, $2, '导出册', 'zip', 'PUBLISHED', 1, now(), now(), now())`,
        [album, GAME],
      );
      await sql.query(
        `INSERT INTO albums.slots (id, album_id, name, position, target) VALUES ($1, $2, '位', 0, '位')`,
        [slot, album],
      );
      for (const [ordinal, itemId] of itemIds.entries())
        await sql.query(
          `INSERT INTO albums.cells (id, album_id, slot_id, product_id, item_id, ordinal) VALUES ($1, $2, $3, 'card', $4, $5)`,
          [randomUUID(), album, slot, itemId, ordinal],
        );
      return album;
    },
    submitExport,
    async exportAlbum(albumId: string, format = "zip", timeoutMs = 20_000) {
      const { job } = await submitExport(albumId, format);
      const done = await waitForJob(engine, database, job.id, ended, timeoutMs);
      expect(done.state, JSON.stringify(done.failure)).toBe("SUCCEEDED");
      return done;
    },
    async zipOf(job: JobView): Promise<Uint8Array> {
      const name = (job.result as { files: { name: string }[] }).files[0]?.name as string;
      const bytes = await storage.readBytes(`exports/${job.id}/${name}`);
      if (bytes === null) throw new Error(`Job ${job.id} has no file ${name}`);
      return bytes;
    },
    async close() {
      await engine.shutdown();
      await sql.end();
      await database.close();
      storage.close();
      await testDb.drop();
    },
  });
}
