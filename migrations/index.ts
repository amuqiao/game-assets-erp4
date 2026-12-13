// @erp4/migrations: the single migrations directory (ADR-0016 §3), applied with drizzle-orm's migrator. Used by the
// start-up task (`./run.sh migrate`) and by testkit, so tests run the same SQL as the development database.
import { readFileSync } from "node:fs";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

/** The drizzle-kit output folder (SQL files and `meta/_journal.json`). */
export const MIGRATIONS_FOLDER = new URL("./sql/", import.meta.url).pathname;

/** Where the migrator records applied migrations (also in drizzle.config.ts). */
export const MIGRATIONS_TABLE = { schema: "drizzle", table: "migrations" } as const;

interface JournalEntry {
  readonly idx: number;
  readonly when: number;
  readonly tag: string;
}

/** The migrations in this checkout, oldest first. */
export function journal(): readonly JournalEntry[] {
  const raw = JSON.parse(readFileSync(new URL("./sql/meta/_journal.json", import.meta.url), "utf8")) as {
    entries: JournalEntry[];
  };
  return raw.entries;
}

/** Applies every pending migration to the database at `url`; `folder` is another drizzle output (an upgrade test's older state). */
export async function runMigrations(url: string, folder: string = MIGRATIONS_FOLDER): Promise<void> {
  const pool = new pg.Pool({ connectionString: url, max: 1 });
  try {
    await migrate(drizzle({ client: pool }), {
      migrationsFolder: folder,
      migrationsSchema: MIGRATIONS_TABLE.schema,
      migrationsTable: MIGRATIONS_TABLE.table,
    });
  } finally {
    await pool.end();
  }
}
