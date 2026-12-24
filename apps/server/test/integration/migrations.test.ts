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
     WHERE table_schema IN ('audit', 'jobs', 'games', 'items', 'albums', 'images', 'audio', 'texts', 'play', 'schedules') ORDER BY 1`,
  );
  expect(rows.map((r) => r.name)).toEqual([
    "albums.albums",
    "albums.archives",
    "albums.cells",
    "albums.releases",
    "albums.slots",
    "audio.calls",
    "audio.evidence",
    "audio.evidence_pins",
    "audio.settings",
    "audit.records",
    "audit.settings",
    "games.games",
    "games.product_changes",
    "games.product_plans",
    "games.products",
    "games.upgrades",
    "images.calls",
    "images.evidence",
    "images.evidence_pins",
    "images.settings",
    "items.audio_workspace_items",
    "items.audio_workspaces",
    "items.blobs",
    "items.grade_ladders",
    "items.grade_tombstones",
    "items.item_sources",
    "items.items",
    "items.model_renders",
    "items.render_presets",
    "jobs.attempts",
    "jobs.job_files",
    "jobs.job_inputs",
    "jobs.job_outputs",
    "jobs.jobs",
    "jobs.workers",
    "play.shares",
    "schedules.runs",
    "schedules.schedules",
    "texts.settings",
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

test("the images ledger keys calls by Job, guards its states and indexes only what the breaker reads", async () => {
  const index = await client.query<{ def: string }>(
    "SELECT indexdef AS def FROM pg_indexes WHERE schemaname = 'images' AND indexname = 'calls_root_inflight_idx'",
  );
  expect(index.rows[0]?.def).toContain("(root_job_id) WHERE (state = ANY (ARRAY['SENDING'::text, 'UNKNOWN'::text]))");
  const key = await client.query<{ def: string }>(
    "SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'calls_pkey' AND connamespace = 'images'::regnamespace",
  );
  expect(key.rows).toEqual([{ def: "PRIMARY KEY (job_id, seq)" }]);
  const insert = (state: string, extra = "") =>
    client.query(
      `INSERT INTO images.calls (job_id, seq, game_id, root_job_id, state, provider, model, created_at, updated_at${extra === "" ? "" : ", sent_by_attempt, sender_boot_id"})
       VALUES (gen_random_uuid(), 0, 'g', gen_random_uuid(), $1, 'FAKE', 'fake-1', now(), now()
         ${extra})`,
      [state],
    );
  await insert("OPENED");
  await insert("SENDING", ", 1, gen_random_uuid()");
  await expect(insert("SENDING")).rejects.toMatchObject({ constraint: "calls_sender" });
  await expect(insert("RECEIVED", ", 1, gen_random_uuid()")).rejects.toMatchObject({ constraint: "calls_received" });
  await expect(insert("LOST", ", 1, gen_random_uuid()")).rejects.toMatchObject({ constraint: "calls_state" });
});

test("a share's token hash is unique hex and its purpose closed", async () => {
  const insert = (hash: string, purpose = "PLAY") =>
    client.query(
      `INSERT INTO play.shares (id, game_id, item_id, player_id, purpose, token_hash, created_at, expires_at)
       VALUES (gen_random_uuid(), 'g', gen_random_uuid(), 'p', $2, $1, now(), now() + interval '2 hours')`,
      [hash, purpose],
    );
  const hash = "a".repeat(64);
  await insert(hash);
  await expect(insert(hash)).rejects.toMatchObject({ constraint: "shares_token_hash" });
  await expect(insert("A".repeat(64))).rejects.toMatchObject({ constraint: "shares_token_hash_hex" });
  await expect(insert("b".repeat(64), "DEMO")).rejects.toMatchObject({ constraint: "shares_purpose" });
});

test("a system schedule is unique per game, owner and key, the platform-level ones (no game) included", async () => {
  const insert = (gameId: string | null, state = "ACTIVE", next: string | null = "now()") =>
    client.query(
      `INSERT INTO schedules.schedules (id, game_id, origin, owner, key, name, rule_kind, cron, timezone, job_type,
         job_params, state, next_run_at, counted_from, created_at, updated_at)
       VALUES (gen_random_uuid(), $1, 'SYSTEM', 'jobs', 'purge', 'p', 'RECURRING', '0 * * * *', 'UTC', 'jobs.purge',
         '{}', $2, ${next ?? "NULL"}, now(), now(), now())`,
      [gameId, state],
    );
  await insert(null);
  await expect(insert(null)).rejects.toMatchObject({ constraint: "schedules_system_key" });
  await insert("g");
  await expect(insert("h", "PAUSED")).rejects.toMatchObject({ constraint: "schedules_next_run" });
  await expect(insert("h", "ACTIVE", null)).rejects.toMatchObject({ constraint: "schedules_next_run" });
});

test("a ladder may be marked invalid only under runtime rules, and tombstones belong to a ladder row", async () => {
  await client.query(
    `INSERT INTO items.grade_ladders (game_id, product_id, source, grades, digest, code_digest, revision)
     VALUES ('g', 'card', 'CODE', '[]', 'd', 'd', 0)`,
  );
  await expect(client.query("UPDATE items.grade_ladders SET invalid = true WHERE game_id = 'g'")).rejects.toMatchObject(
    { constraint: "grade_ladders_invalid" },
  );
  await client.query("UPDATE items.grade_ladders SET source = 'RUNTIME', invalid = true WHERE game_id = 'g'");
  await expect(
    client.query("INSERT INTO items.grade_tombstones VALUES ('g', 'nope', 'gold', now())"),
  ).rejects.toMatchObject({ constraint: "grade_tombstones_ladder" });
});

test("records every journal entry once; running again applies nothing", async () => {
  await runMigrations(testDb.url);
  const { rows } = await client.query<{ created_at: string }>("SELECT created_at FROM drizzle.migrations ORDER BY id");
  expect(rows.map((r) => Number(r.created_at))).toEqual(journal().map((e) => e.when));
});
