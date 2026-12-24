// What the albums integration tests share: the host assembled as the api process assembles it (every module, the
// albums routes over the real items and games services, the albums reference checker) on PostgreSQL + MinIO, with a
// small test game; with `worker: true` the Job engine runs in this process (allocation and export are Jobs). Items are
// created through the items service (their bytes stored, so exports can read them); albums are driven through HTTP
// (`app.inject`), so routes, use cases and SQL run together.

import { randomUUID } from "node:crypto";
import { Writable } from "node:stream";
import { inflateRawSync } from "node:zlib";
import { migrateEngine } from "@erp4/jobs";
import type { ItemsService } from "@erp4/mod-items";
import {
  createAudit,
  createDatabase,
  createLogger,
  createS3Storage,
  type Database,
  type HttpServer,
  type ReferenceChecker,
  runInContext,
  type S3Storage,
  sha256Hex,
} from "@erp4/platform";
import {
  type AllocatorDeclaration,
  defineGame,
  defineProduct,
  defineSlotSpec,
  type ExporterDeclaration,
  type GameDeclaration,
} from "@erp4/sdk";
import { createTestDatabase, migrateDatabase, type TestDatabase, testServices, uniqueBucketName } from "@erp4/testkit";
import { waitUntil } from "@erp4/testkit/jobs";
import pg from "pg";
import { z } from "zod";
import { configIssueSource } from "../../host/config-issues.ts";
import { createApiApp } from "../../host/http/api-app.ts";
import {
  assembleHost,
  createAudioSends,
  createFakeMatcher,
  createImageSends,
  type Host,
  type HostOptions,
} from "../../host/index.ts";
import { syncGradeLadders, syncProducts } from "../../host/process.ts";
import { systemStatusProbe } from "../../host/system-status.ts";
import { testGameVersion } from "./game-version.ts";

export const GAME = "shelf";
export const HOST = { host: "127.0.0.1:5401" };
export const WRITE = { ...HOST, "x-client": "CLI" };

const named = (id: string, title: string) =>
  defineProduct({
    id,
    title,
    attributes: [
      { name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN", key: true },
      {
        name: "rarity",
        title: "稀有度",
        type: "ENUM",
        enum_values: [
          { value: "N", title: "普通" },
          { value: "SR", title: "超稀有" },
        ],
        required: false,
        source: "GIVEN",
      },
    ],
    title_attribute: "name",
    media: { content: ["image/png"] },
    default_grades: [{ id: "top", title: "顶级", groups: [[{ attribute: "rarity", op: "EQ", value: "SR" }]] }],
  });

/** A product with a slot attribute (ADR-0042 §9): items name the slot they are for; a slot's spec caps the height. */
const skin = (id = "skin") =>
  defineProduct({
    id,
    title: id,
    attributes: [
      { name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN", key: true },
      { name: "target_slot", title: "目标册位", type: "STRING", required: false, source: "GIVEN" },
      { name: "height", title: "高", type: "INTEGER", required: false, source: "GIVEN" },
    ],
    title_attribute: "name",
    media: { content: ["image/png"] },
    slot_attribute: "target_slot",
    slot_spec: defineSlotSpec({
      schema: z.strictObject({ max_height: z.int() }),
      conditions: (spec) => [{ attribute: "height", op: "RANGE", value: { max: spec.max_height } }],
    }),
  });

/** The test game; without `relic` once the product left the code (deactivated by the next product sync). */
export function shelfGame(
  options: {
    relic?: boolean;
    /** Adds the `skin` and `badge` products (slot attribute and spec). */
    slotted?: boolean;
    allocators?: readonly AllocatorDeclaration[];
    exporters?: readonly ExporterDeclaration[];
  } = {},
): GameDeclaration {
  return defineGame({
    id: GAME,
    title: "书架",
    products: [
      named("card", "卡"),
      named("deck", "卡组"),
      ...(options.relic === false ? [] : [named("relic", "遗物")]),
      ...(options.slotted === true ? [skin(), skin("badge")] : []),
    ],
    jobs: [],
    ...(options.allocators === undefined ? {} : { allocators: options.allocators }),
    ...(options.exporters === undefined ? {} : { exporters: options.exporters }),
  });
}

export interface AlbumsHarness {
  readonly testDb: TestDatabase;
  readonly database: Database;
  readonly host: Host;
  readonly app: HttpServer;
  readonly items: ItemsService;
  readonly holders: ReferenceChecker;
  /** Plain SQL for assertions and arranging rows. */
  readonly sql: pg.Pool;
  readonly storage: S3Storage;
  /** The object bucket: a later harness on the same database passes it as `bucket` to read the same files. */
  readonly bucket: string;
  close(options?: { keepDatabase?: boolean }): Promise<void>;
}

/** Assembles the host on a migrated database (a new one unless `testDb` is given) and syncs products and ladders. */
export async function openAlbumsHarness(
  options: {
    games?: readonly GameDeclaration[];
    gameVersion?: (id: string) => string;
    blenderImage?: string;
    builderImages?: Record<string, string>;
    imageProviders?: HostOptions["images"]["providers"];
    testDb?: TestDatabase;
    bucket?: string;
    poolMax?: number;
    /** Runs the Job engine's worker in this process. */
    worker?: boolean;
    /** Only the engine's client: Jobs are admitted and wait for a worker (a later harness on the same database). */
    client?: boolean;
  } = {},
): Promise<AlbumsHarness> {
  const testDb = options.testDb ?? (await createTestDatabase());
  if (options.testDb === undefined) {
    await migrateDatabase(testDb.url);
    await migrateEngine(testDb.url);
  }
  const { s3 } = testServices();
  const bucket = options.bucket ?? uniqueBucketName();
  const storage: S3Storage = createS3Storage({ ...s3, forcePathStyle: true, bucket });
  await storage.ensureBucket();
  const database = createDatabase({
    url: testDb.url,
    poolMax: options.poolMax ?? 16,
    logger: createLogger({ level: "fatal" }),
  });
  const logger = createLogger({ level: "error", destination: new Writable({ write: (_c, _e, done) => done() }) });
  const host = assembleHost({
    platform: { database, storage, audit: createAudit(), logger },
    settings: {
      jobs: { compute_threads: 1 },
      production: { blender_image: options.blenderImage, builder_images: options.builderImages },
      items: { import_max_bytes: 1024 * 1024 },
      images: {},
      audio: {},
    },
    engine: { databaseUrl: testDb.url, computeThreads: 1, applicationName: "erp4-test", queuePollingMs: 50 },
    images: {
      openai: null,
      sends: createImageSends(),
      matcher: createFakeMatcher(),
      ...(options.imageProviders ? { providers: options.imageProviders } : {}),
    },
    audio: { gemini: null, sends: createAudioSends() },
    texts: { openai: null },
    gameVersion: options.gameVersion ?? testGameVersion,
    games: options.games ?? [shelfGame()],
  });
  if (options.worker === true) await host.engine.launchWorker();
  else if (options.client === true) await host.engine.connect();
  const parts = { database, logger } as Parameters<typeof syncProducts>[1];
  await syncProducts(host, parts);
  await syncGradeLadders(host, parts, { regrade: true });
  const app = await createApiApp({
    logger,
    errors: host.assembled.registry.errors,
    routes: host.assembled.routes.map((r) => r.value),
    players: [],
    configIssues: configIssueSource(host, database),
    status: systemStatusProbe({ database, storage, jobs: host.engine, logger }),
  });
  const holders = host.assembled.referenceCheckers.find((c) => c.owner === "module albums")?.value;
  if (holders === undefined) throw new Error("The albums reference checker is not registered");
  const sql = new pg.Pool({ connectionString: testDb.url, max: 4 });
  return {
    testDb,
    database,
    host,
    app,
    items: host.assembled.services.get("items") as ItemsService,
    holders,
    sql,
    storage,
    bucket,
    async close(closeOptions = {}) {
      await sql.end();
      await app.close();
      if (options.worker === true || options.client === true) await host.engine.shutdown();
      storage.close();
      await database.close();
      if (closeOptions.keepDatabase !== true) await testDb.drop();
    },
  };
}

/** Creates live items of a product through the items service (ledger first, then the bytes, as production does). */
export async function createItems(
  h: AlbumsHarness,
  productId: string,
  items: readonly {
    name: string;
    rarity?: "N" | "SR";
    recommended?: boolean;
    /** Further attributes (the `skin` product's `target_slot`, `height`). */
    attributes?: Readonly<Record<string, string | number>>;
  }[],
): Promise<string[]> {
  const prepared = items.map((item) => {
    const bytes = new TextEncoder().encode(`${productId}-${item.name}-${randomUUID()}`);
    return {
      bytes,
      item: {
        attributes: {
          name: item.name,
          ...(item.rarity === undefined ? {} : { rarity: item.rarity }),
          ...item.attributes,
        },
        content: { sha256: sha256Hex(bytes), size_bytes: bytes.byteLength, media_type: "image/png" },
        report: null,
        sources: [],
        recommended: item.recommended ?? false,
      },
    };
  });
  const full = prepared.map((p) => p.item);
  await h.database.transaction(async (tx) => {
    for (const item of full) await h.items.registerBlob(tx, item.content);
  });
  for (const p of prepared) await h.items.putBlob(p.bytes, "image/png");
  const ids = await runInContext({ request_id: randomUUID(), source: "CLI", game_id: GAME }, () =>
    h.database.transaction((tx) =>
      h.items.createItems(tx, { game_id: GAME, product_id: productId, producer_job_id: null, items: full }),
    ),
  );
  return [...ids];
}

type Method = "GET" | "POST" | "PATCH" | "DELETE" | "PUT";

/** One albums request of the test game; writes carry `X-Client`, `ifMatch` adds `If-Match`. */
export async function call(
  h: AlbumsHarness,
  method: Method,
  path: string,
  options: { body?: unknown; ifMatch?: string; game?: string; idempotencyKey?: string } = {},
) {
  const headers: Record<string, string> = { ...(method === "GET" ? HOST : WRITE) };
  if (options.idempotencyKey !== undefined) headers["idempotency-key"] = options.idempotencyKey;
  if (options.ifMatch !== undefined) headers["if-match"] = options.ifMatch;
  if (method === "PATCH") headers["content-type"] = "application/merge-patch+json";
  const response = await h.app.inject({
    method,
    url: `/api/games/${options.game ?? GAME}${path}`,
    headers,
    ...(options.body === undefined
      ? {}
      : { payload: method === "PATCH" ? JSON.stringify(options.body) : (options.body as object) }),
  });
  // A 204 has no body.
  const body = response.body === "" ? null : response.json();
  return { status: response.statusCode, etag: response.headers.etag as string | undefined, body };
}

/** 使用测试供应商，经正式配置接口启用音效和音乐。 */
export async function enableFakeAudio(h: AlbumsHarness, game: string) {
  const current = await call(h, "GET", "/audio-settings", { game });
  if (current.status !== 200 || !current.etag) throw Error("Missing audio settings or ETag");
  const pair = { provider: "FAKE", default_model: "fake-audio" };
  const saved = await call(h, "PUT", "/audio-settings", {
    game,
    ifMatch: current.etag,
    body: { sfx: pair, music: pair, voice: { provider: null, default_model: null } },
  });
  if (saved.status !== 200) throw Error("Failed to set fake audio provider: " + JSON.stringify(saved.body));
}

export interface CreatedAlbum {
  readonly id: string;
  readonly etag: string;
  readonly slots: { id: string; name: string; requirements: { product_id: string; count: number }[] }[];
}

export async function createAlbum(
  h: AlbumsHarness,
  name: string,
  slots: readonly { name: string; requirements: { product_id: string; count: number }[] }[],
  exporter = "zip",
): Promise<CreatedAlbum> {
  const created = await call(h, "POST", "/albums", { body: { name, exporter, slots } });
  if (created.status !== 201) throw new Error(`Album not created: ${JSON.stringify(created.body)}`);
  return { id: created.body.id, etag: created.etag as string, slots: created.body.slots };
}

export interface CellView {
  id: string;
  slot_id: string;
  product_id: string;
  item: { id: string } | null;
}

export async function cellsOf(h: AlbumsHarness, albumId: string): Promise<CellView[]> {
  const read = await call(h, "GET", `/albums/${albumId}/cells`);
  if (read.status !== 200) throw new Error(`Cells not read: ${JSON.stringify(read.body)}`);
  return read.body.cells;
}

export async function etagOf(h: AlbumsHarness, albumId: string): Promise<string> {
  return (await call(h, "GET", `/albums/${albumId}`)).etag as string;
}

/** Places items: `[cell, item]` pairs on empty cells. */
export async function place(h: AlbumsHarness, albumId: string, pairs: readonly (readonly [string, string])[]) {
  return call(h, "POST", `/albums/${albumId}:set-cells`, {
    body: { changes: pairs.map(([cell_id, item_id]) => ({ cell_id, expected_item_id: null, item_id })) },
  });
}

// biome-ignore lint/suspicious/noExplicitAny: Job bodies are read loosely; their shape is the OpenAPI's.
export type JobBody = Record<string, any>;

/** Reads the Job until it ends. */
export async function settled(h: AlbumsHarness, jobId: string, game = GAME, timeoutMs = 30_000): Promise<JobBody> {
  let last: JobBody = {};
  await waitUntil(
    async () => {
      const read = await h.app.inject({ method: "GET", url: `/api/games/${game}/jobs/${jobId}`, headers: HOST });
      last = read.json();
      return ["SUCCEEDED", "FAILED", "CANCELED"].includes(last.state);
    },
    timeoutMs,
    `Job ${jobId} settled`,
  );
  return last;
}

/** `:allocate` with the album's current ETag; returns the accepted Job once it ended. */
export async function allocate(
  h: AlbumsHarness,
  albumId: string,
  body: { mode: "EMPTY_ONLY" | "ALL"; allocator?: string; fill_unmatched?: boolean },
): Promise<JobBody> {
  const submitted = await call(h, "POST", `/albums/${albumId}:allocate`, { body, ifMatch: await etagOf(h, albumId) });
  if (submitted.status !== 202) throw new Error(`Allocation not accepted: ${JSON.stringify(submitted.body)}`);
  return settled(h, submitted.body.id);
}

/**
 * The entries of an export ZIP, in archive order (test reading only: fflate writes every size in the local headers,
 * stored or deflated, so walking the local headers is enough; the server package does not depend on fflate).
 */
export function readZip(bytes: Uint8Array): Record<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entries: Record<string, Uint8Array> = {};
  let at = 0;
  while (at + 30 <= bytes.byteLength && view.getUint32(at, true) === 0x04034b50) {
    const method = view.getUint16(at + 8, true);
    const size = view.getUint32(at + 18, true);
    const nameLength = view.getUint16(at + 26, true);
    const extraLength = view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 30, at + 30 + nameLength));
    const start = at + 30 + nameLength + extraLength;
    const data = bytes.subarray(start, start + size);
    if (method !== 0 && method !== 8) throw new Error(`ZIP entry ${name} uses method ${method}`);
    entries[name] = method === 0 ? data : new Uint8Array(inflateRawSync(data));
    at = start + size;
  }
  return entries;
}
