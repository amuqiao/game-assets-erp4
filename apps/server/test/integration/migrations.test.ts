// migrations/ on an empty database: every module schema, the hand-written Job trigger and deferrable album constraint,
// and re-running is a no-op.
import { journal, runMigrations } from "@erp4/migrations";
import { createTestDatabase, type TestDatabase } from "@erp4/testkit";
import { waitUntil } from "@erp4/testkit/jobs";
import pg from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";

let testDb: TestDatabase;
let client: pg.Client;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  client = new pg.Client({ connectionString: testDb.url });
  await client.connect();
});

afterAll(async () => {
  await client.end();
  await testDb.drop();
});

test("creates every module schema and table", async () => {
  const { rows } = await client.query<{ name: string }>(
    `SELECT table_schema || '.' || table_name AS name FROM information_schema.tables
     WHERE table_schema IN ('audit', 'jobs', 'games', 'items', 'albums') ORDER BY 1`,
  );
  expect(rows.map((r) => r.name)).toEqual([
    "albums.albums",
    "albums.cells",
    "albums.slots",
    "audit.records",
    "games.products",
    "items.blobs",
    "items.grade_ladders",
    "items.item_sources",
    "items.items",
    "jobs.attempts",
    "jobs.job_files",
    "jobs.job_inputs",
    "jobs.job_outputs",
    "jobs.jobs",
    "jobs.workers",
  ]);
});

test("keeps the expression index and the state-change trigger drizzle-kit cannot write", async () => {
  const index = await client.query<{ def: string }>(
    "SELECT indexdef AS def FROM pg_indexes WHERE schemaname = 'jobs' AND indexname = 'jobs_idempotency_key'",
  );
  expect(index.rows[0]?.def).toContain(
    "COALESCE(game_id, ''::text), idempotency_key) WHERE (idempotency_key IS NOT NULL)",
  );

  const notified: string[] = [];
  client.on("notification", (message) => notified.push(`${message.channel}:${message.payload}`));
  await client.query("LISTEN erp4_job_changed");
  const insert = (id: string) =>
    client.query(
      `INSERT INTO jobs.jobs (id, type, state, root_job_id, params, params_hash, basis, source, request_id, current_attempt)
       VALUES ($1, 't.t', 'QUEUED', $1, '{}', 'h', '{}', 'CLI', 'r', 1)`,
      [id],
    );
  const [first, second] = ["0190a5b0-0000-7000-8000-000000000001", "0190a5b0-0000-7000-8000-000000000002"];
  await insert(first);
  // Not a state change: no notification. The second insert marks where one would have appeared.
  await client.query("UPDATE jobs.jobs SET priority = 7 WHERE id = $1", [first]);
  await insert(second);
  await client.query("UPDATE jobs.jobs SET state = 'RUNNING' WHERE id = $1", [first]);
  await waitUntil(() => notified.length >= 3, 10_000, "three notifications");
  expect(notified.slice(0, 3)).toEqual([first, second, first].map((id) => `erp4_job_changed:${id}`));
});

test("keeps the deferrable cell uniqueness and the object-action index drizzle-kit cannot write or must not lose", async () => {
  const constraint = await client.query<{ deferrable: boolean; deferred: boolean; def: string }>(
    `SELECT condeferrable AS deferrable, condeferred AS deferred, pg_get_constraintdef(oid) AS def
     FROM pg_constraint WHERE conname = 'cells_album_item'`,
  );
  expect(constraint.rows).toEqual([
    { deferrable: true, deferred: false, def: "UNIQUE (album_id, item_id) DEFERRABLE" },
  ]);
  const index = await client.query<{ def: string }>(
    "SELECT indexdef AS def FROM pg_indexes WHERE schemaname = 'jobs' AND indexname = 'jobs_target_idx'",
  );
  expect(index.rows[0]?.def).toContain("(target_kind, target_id, target_action, created_at)");
});

test("records every journal entry once; running again applies nothing", async () => {
  await runMigrations(testDb.url);
  const { rows } = await client.query<{ created_at: string }>("SELECT created_at FROM drizzle.migrations ORDER BY id");
  expect(rows.map((r) => Number(r.created_at))).toEqual(journal().map((e) => e.when));
});
