// What the audit integration tests share: a migrated database of their own, the platform's audit port writing into
// `audit.records`, the module's parts wired as the host wires them (small bounds and batches for tests) and its routes
// on a real listener (the export is checked on the socket: complete or not).
import { randomUUID } from "node:crypto";
import { Writable } from "node:stream";
import {
  createAudit,
  createDatabase,
  createErrorRegistry,
  createHttpServer,
  createLogger,
  type Database,
  type ErrorDefinition,
  type FrozenRegistry,
  type HttpServer,
  PLATFORM_ERRORS,
  type RequestSource,
  runInContext,
} from "@erp4/platform";
import { createTestDatabase, migrateDatabase, type TestDatabase } from "@erp4/testkit";
import pg from "pg";
import { AUDIT_ERRORS } from "../../contract/errors.ts";
import { type AuditPartsOptions, auditParts } from "../../module.ts";

export const GAMES = ["g1", "g2"];

export const WRITE = { "x-client": "CLI" };

/** The test's own plain-SQL connections, told apart from the module's in `pg_stat_activity`. */
export const PROBE_APPLICATION = "audit-test-probe";

/** Only `game(id)` is read: whether the game exists. */
const registry: Pick<FrozenRegistry, "game"> = {
  game: (id) => (GAMES.includes(id) ? ({ id } as unknown as ReturnType<FrozenRegistry["game"]>) : undefined),
};

export interface AuditHarness {
  readonly testDb: TestDatabase;
  readonly database: Database;
  readonly audit: ReturnType<typeof createAudit>;
  readonly parts: ReturnType<typeof auditParts>;
  readonly app: HttpServer;
  /** `http://127.0.0.1:<port>`. */
  readonly base: string;
  readonly sql: pg.Pool;
  /** Writes one record as `source` would, in its own transaction (`game` null: a platform record). */
  record(
    game: string | null,
    entry: { kind?: string; id?: string; name?: string; action?: string; before?: object; after?: object },
    context?: { request_id?: string; source?: RequestSource },
  ): Promise<void>;
  close(): Promise<void>;
}

export async function openAuditHarness(
  options: Pick<AuditPartsOptions, "export" | "retentionBatchSize"> & {
    readonly errors?: readonly ErrorDefinition[];
  } = {},
): Promise<AuditHarness> {
  const testDb = await createTestDatabase();
  await migrateDatabase(testDb.url);
  const database = createDatabase({ url: testDb.url, poolMax: 8, logger: createLogger({ level: "fatal" }) });
  const audit = createAudit();
  const parts = auditParts({ registry, database, audit, ...options });
  const logger = createLogger({ level: "fatal", destination: new Writable({ write: (_c, _e, done) => done() }) });
  const app = await createHttpServer({
    logger,
    errors: createErrorRegistry([...PLATFORM_ERRORS, ...AUDIT_ERRORS, ...(options.errors ?? [])]),
  });
  for (const route of parts.routes) app.route(route);
  await app.listen({ host: "127.0.0.1", port: 0 });
  const address = app.server.address();
  if (address === null || typeof address === "string") throw new Error("no TCP address");
  const sql = new pg.Pool({ connectionString: testDb.url, max: 2, application_name: PROBE_APPLICATION });
  return {
    testDb,
    database,
    audit,
    parts,
    app,
    sql,
    base: `http://127.0.0.1:${address.port}`,
    async record(game, entry, context = {}) {
      await runInContext(
        {
          request_id: context.request_id ?? randomUUID(),
          source: context.source ?? "CLI",
          ...(game === null ? {} : { game_id: game }),
        },
        () =>
          database.transaction((tx) =>
            audit.record(tx, {
              object: {
                kind: (entry.kind ?? "ITEM") as "ITEM",
                id: entry.id ?? randomUUID(),
                name: entry.name ?? "名字",
              },
              action: (entry.action ?? "ITEM_CREATE") as "ITEM_CREATE",
              ...(entry.before === undefined ? {} : { before: entry.before as Record<string, unknown> }),
              ...(entry.after === undefined ? {} : { after: entry.after as Record<string, unknown> }),
            }),
          ),
      );
    },
    async close() {
      await sql.end();
      await app.close();
      await database.close();
      await testDb.drop();
    },
  };
}
