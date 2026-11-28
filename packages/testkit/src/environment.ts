// The services an integration run shares (started once by the global setup) and how a test file isolates itself:
// its own database on the shared PostgreSQL, its own bucket on the shared MinIO.
import { randomUUID } from "node:crypto";
import { runMigrations } from "@erp4/migrations";
import pg from "pg";
import { inject } from "vitest";

export interface TestServices {
  /** Admin connection URI of the shared PostgreSQL (database `postgres`). */
  readonly postgresUrl: string;
  readonly s3: {
    readonly endpoint: string;
    readonly region: string;
    readonly accessKeyId: string;
    readonly secretAccessKey: string;
  };
}

declare module "vitest" {
  interface ProvidedContext {
    erp4Services: TestServices;
  }
}

/** The shared services; only inside the integration (and e2e) projects, whose global setup provides them. */
export function testServices(): TestServices {
  return inject("erp4Services");
}

function uniqueName(prefix: string): string {
  return `${prefix}_${randomUUID().replaceAll("-", "").slice(0, 16)}`;
}

export interface TestDatabase {
  readonly url: string;
  /** Drops the database (close your pools first). */
  drop(): Promise<void>;
}

/** Applies the repository's migrations (migrations/, the same SQL as the development database) to `url`. */
export async function migrateDatabase(url: string): Promise<void> {
  await runMigrations(url);
}

/** Creates an empty database for one test file and returns its URL. */
export async function createTestDatabase(): Promise<TestDatabase> {
  const { postgresUrl } = testServices();
  const name = uniqueName("test");
  const admin = new pg.Client({ connectionString: postgresUrl });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE ${name}`);
  } finally {
    await admin.end();
  }
  const url = new URL(postgresUrl);
  url.pathname = `/${name}`;
  return {
    url: url.toString(),
    async drop() {
      const client = new pg.Client({ connectionString: postgresUrl });
      await client.connect();
      try {
        // A pool's `end()` resolves before its sockets close; dropping WITH (FORCE) in that moment terminates
        // connections whose clients no longer listen for errors (an uncaught 57P01). Let them leave first; FORCE
        // only ends what is still connected after that (a test that leaked a connection).
        for (let polls = 0; polls < 100; polls += 1) {
          const { rows } = await client.query<{ n: number }>(
            "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = $1",
            [name],
          );
          if (rows[0]?.n === 0) break;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        await client.query(`DROP DATABASE ${name} WITH (FORCE)`);
      } finally {
        await client.end();
      }
    },
  };
}

/** A bucket name no other test file uses (create it with the storage adapter's `ensureBucket`). */
export function uniqueBucketName(): string {
  return uniqueName("test").replaceAll("_", "-");
}
