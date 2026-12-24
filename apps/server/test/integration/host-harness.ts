// The host as the processes run it, on PostgreSQL + MinIO, in this test process: migrations, assembly (the example game
// and any test games), the engine launched here (so test games can be steered from the test), the start-up syncs and
// the api listener with every assembled route.

import { Writable } from "node:stream";
import { type JobEngine, migrateEngine } from "@erp4/jobs";
import {
  createAudit,
  createDatabase,
  createLogger,
  createS3Storage,
  type Database,
  type HttpServer,
  type S3Storage,
} from "@erp4/platform";
import type { GameDeclaration } from "@erp4/sdk";
import { createTestDatabase, migrateDatabase, type TestDatabase, testServices, uniqueBucketName } from "@erp4/testkit";
import pg from "pg";
import { configIssueSource } from "../../host/config-issues.ts";
import { createApiApp } from "../../host/http/api-app.ts";
import {
  assembleHost,
  createAudioSends,
  createFakeMatcher,
  createImageSends,
  GAMES,
  type Host,
  type HostOptions,
} from "../../host/index.ts";
import { syncGradeLadders, syncProducts } from "../../host/process.ts";
import { systemStatusProbe } from "../../host/system-status.ts";
import { testGameVersion } from "./game-version.ts";

export const HOST = { host: "127.0.0.1:5401" };

export interface HostHarness {
  readonly testDb: TestDatabase;
  readonly database: Database;
  readonly storage: S3Storage;
  readonly host: Host;
  readonly engine: JobEngine;
  readonly app: HttpServer;
  /** Plain SQL for assertions and arranging rows (outside the modules' stores). */
  readonly sql: pg.Pool;
  close(): Promise<void>;
}

export interface HostHarnessOptions {
  readonly games?: readonly GameDeclaration[];
  /** The images module's test options: a scripted stand-in provider, failpoints (the account stays unset). */
  readonly images?: Pick<HostOptions["images"], "providers" | "failpoint">;
  /** The texts module's test options: the fake provider's script (the account stays unset). */
  readonly texts?: Pick<HostOptions["texts"], "fake">;
  /** False leaves out the DBOS minute schedule: the test runs the minute task itself (`engine.runMaintenance`). */
  readonly minuteSchedule?: boolean;
}

export async function openHostHarness(options: HostHarnessOptions = {}): Promise<HostHarness> {
  const testDb = await createTestDatabase();
  await migrateDatabase(testDb.url);
  await migrateEngine(testDb.url);
  const { s3 } = testServices();
  const storage = createS3Storage({ ...s3, forcePathStyle: true, bucket: uniqueBucketName() });
  await storage.ensureBucket();
  const database = createDatabase({ url: testDb.url, poolMax: 16, logger: createLogger({ level: "fatal" }) });
  const logger = createLogger({ level: "error", destination: new Writable({ write: (_c, _e, done) => done() }) });
  const host = assembleHost({
    platform: { database, storage, audit: createAudit(), logger },
    settings: {
      jobs: { compute_threads: 1 },
      production: {},
      items: { import_max_bytes: 1024 * 1024 },
      images: {},
      audio: {},
    },
    engine: {
      databaseUrl: testDb.url,
      computeThreads: 1,
      applicationName: "erp4-test",
      queuePollingMs: 50,
      ...(options.minuteSchedule === undefined ? {} : { minuteSchedule: options.minuteSchedule }),
    },
    images: { openai: null, sends: createImageSends(), matcher: createFakeMatcher(), ...options.images },
    audio: { gemini: null, sends: createAudioSends() },
    texts: { openai: null, ...options.texts },
    gameVersion: testGameVersion,
    games: options.games ?? GAMES,
  });
  const engine = host.engine;
  await engine.launchWorker();
  await syncProducts(host, { database, logger } as Parameters<typeof syncProducts>[1]);
  await syncGradeLadders(host, { database, logger } as Parameters<typeof syncGradeLadders>[1], { regrade: true });
  const app = await createApiApp({
    logger,
    errors: host.assembled.registry.errors,
    routes: host.assembled.routes.map((r) => r.value),
    players: [],
    configIssues: configIssueSource(host, database),
    status: systemStatusProbe({ database, storage, jobs: engine, logger }),
  });
  const sql = new pg.Pool({ connectionString: testDb.url, max: 2 });
  return {
    sql,
    testDb,
    database,
    storage,
    host,
    engine,
    app,
    async close() {
      await sql.end();
      await app.close();
      await engine.shutdown();
      storage.close();
      await database.close();
      await testDb.drop();
    },
  };
}
