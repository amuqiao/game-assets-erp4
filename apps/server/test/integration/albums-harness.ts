// What the albums integration tests share: the host assembled as the api process assembles it (every module, the
// albums routes over the real items and games services, the albums reference checker) on PostgreSQL, with a small test
// game, without launching the Job engine (albums of M3 step 2 submit no Job). Items are created through the items
// service; albums are driven through HTTP (`app.inject`), so routes, use cases and SQL run together.
import { randomUUID } from "node:crypto";
import { Writable } from "node:stream";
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
import { defineGame, defineProduct, type GameDeclaration } from "@erp4/sdk";
import { createTestDatabase, migrateDatabase, type TestDatabase, testServices, uniqueBucketName } from "@erp4/testkit";
import pg from "pg";
import { createApiApp } from "../../host/http/api-app.ts";
import { assembleHost, type Host } from "../../host/index.ts";
import { syncGradeLadders, syncProducts } from "../../host/process.ts";
import { systemStatusProbe } from "../../host/system-status.ts";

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

/** The test game; without `relic` once the product left the code (deactivated by the next product sync). */
export function shelfGame(options: { relic: boolean } = { relic: true }): GameDeclaration {
  return defineGame({
    id: GAME,
    title: "书架",
    errorPrefix: "SHELF",
    products: [named("card", "卡"), named("deck", "卡组"), ...(options.relic ? [named("relic", "遗物")] : [])],
    jobs: [],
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
  close(options?: { keepDatabase?: boolean }): Promise<void>;
}

/** Assembles the host on a migrated database (a new one unless `testDb` is given) and syncs products and ladders. */
export async function openAlbumsHarness(
  options: { games?: readonly GameDeclaration[]; testDb?: TestDatabase; poolMax?: number } = {},
): Promise<AlbumsHarness> {
  const testDb = options.testDb ?? (await createTestDatabase());
  if (options.testDb === undefined) await migrateDatabase(testDb.url);
  const { s3 } = testServices();
  const storage: S3Storage = createS3Storage({ ...s3, forcePathStyle: true, bucket: uniqueBucketName() });
  const database = createDatabase({ url: testDb.url, poolMax: options.poolMax ?? 16 });
  const logger = createLogger({ level: "error", destination: new Writable({ write: (_c, _e, done) => done() }) });
  const host = assembleHost({
    platform: { database, storage, audit: createAudit(), logger },
    settings: { jobs: { compute_threads: 1 }, items: { import_max_bytes: 1024 * 1024 } },
    engine: { databaseUrl: testDb.url, computeThreads: 1, applicationName: "erp4-test" },
    games: options.games ?? [shelfGame()],
  });
  const parts = { database, logger } as Parameters<typeof syncProducts>[1];
  await syncProducts(host, parts);
  await syncGradeLadders(host, parts, { regrade: true });
  const app = await createApiApp({
    logger,
    errors: host.assembled.registry.errors,
    routes: host.assembled.routes.map((r) => r.value),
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
    async close(closeOptions = {}) {
      await sql.end();
      await app.close();
      storage.close();
      await database.close();
      if (closeOptions.keepDatabase !== true) await testDb.drop();
    },
  };
}

/** Creates live items of a product through the items service (ledger first, as production does). */
export async function createItems(
  h: AlbumsHarness,
  productId: string,
  items: readonly { name: string; rarity?: "N" | "SR"; recommended?: boolean }[],
): Promise<string[]> {
  const full = items.map((item) => {
    const bytes = new TextEncoder().encode(`${productId}-${item.name}-${randomUUID()}`);
    return {
      attributes: { name: item.name, ...(item.rarity === undefined ? {} : { rarity: item.rarity }) },
      content: { sha256: sha256Hex(bytes), size_bytes: bytes.byteLength, media_type: "image/png" },
      report: null,
      sources: [],
      recommended: item.recommended ?? false,
    };
  });
  await h.database.transaction(async (tx) => {
    for (const item of full) await h.items.registerBlob(tx, item.content);
  });
  const ids = await runInContext({ request_id: randomUUID(), source: "CLI", game_id: GAME }, () =>
    h.database.transaction((tx) =>
      h.items.createItems(tx, { game_id: GAME, product_id: productId, producer_job_id: null, items: full }),
    ),
  );
  return [...ids];
}

type Method = "GET" | "POST" | "PATCH" | "DELETE";

/** One albums request of the test game; writes carry `X-Client`, `ifMatch` adds `If-Match`. */
export async function call(
  h: AlbumsHarness,
  method: Method,
  path: string,
  options: { body?: unknown; ifMatch?: string; game?: string } = {},
) {
  const headers: Record<string, string> = { ...(method === "GET" ? HOST : WRITE) };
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
  return { status: response.statusCode, etag: response.headers.etag as string | undefined, body: response.json() };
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
): Promise<CreatedAlbum> {
  const created = await call(h, "POST", "/albums", { body: { name, slots } });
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
