// The consistent read of allocation and export executions (ADR-0026 §3, §5): `store.snapshot(tx)` makes a fresh
// transaction REPEATABLE READ READ ONLY, so the revision, the cells and every later read see one committed state even
// while another transaction commits a placement or a revision change, and nothing can be written through it.
import { randomUUID } from "node:crypto";
import { createDatabase, createLogger, type Database } from "@erp4/platform";
import { createTestDatabase, migrateDatabase, type TestDatabase } from "@erp4/testkit";
import pg from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";
import { albumStore } from "../../infrastructure/album-store.ts";

let testDb: TestDatabase;
let database: Database;
let other: pg.Client;
const store = albumStore();
const ALBUM = randomUUID();
const SLOT = randomUUID();
const CELL = randomUUID();

beforeAll(async () => {
  testDb = await createTestDatabase();
  await migrateDatabase(testDb.url);
  database = createDatabase({ url: testDb.url, poolMax: 2, logger: createLogger({ level: "fatal" }) });
  other = new pg.Client({ connectionString: testDb.url });
  await other.connect();
  await other.query(
    `INSERT INTO albums.albums (id, game_id, name, exporter, state, created_at, updated_at) VALUES ($1, 'g', '册', 'zip', 'DRAFT', now(), now())`,
    [ALBUM],
  );
  await other.query(`INSERT INTO albums.slots (id, album_id, name, position, target) VALUES ($1, $2, '位', 0, '位')`, [
    SLOT,
    ALBUM,
  ]);
  await other.query(
    `INSERT INTO albums.cells (id, album_id, slot_id, product_id, item_id, ordinal) VALUES ($1, $2, $3, 'card', NULL, 0)`,
    [CELL, ALBUM, SLOT],
  );
});

afterAll(async () => {
  await other.end();
  await database.close();
  await testDb.drop();
});

test("reads after the first see the state of the first, whatever commits in between", async () => {
  const placed = randomUUID();
  const seen = await database.transaction(async (tx) => {
    await store.snapshot(tx);
    const before = await store.find(tx, "g", ALBUM);
    // Another transaction commits a placement and a revision change after the snapshot's first read.
    await other.query("UPDATE albums.cells SET item_id = $1 WHERE id = $2", [placed, CELL]);
    await other.query("UPDATE albums.albums SET revision = revision + 1 WHERE id = $1", [ALBUM]);
    const after = await store.find(tx, "g", ALBUM);
    const cells = await store.cells(tx, ALBUM);
    return { before: before?.revision, after: after?.revision, item: cells[0]?.item_id };
  });
  expect(seen).toEqual({ before: 0, after: 0, item: null });
  // A new transaction sees the committed change.
  const now = await database.transaction(async (tx) => (await store.cells(tx, ALBUM))[0]?.item_id);
  expect(now).toBe(placed);
});

test("the snapshot is read only: a write through it fails", async () => {
  await expect(
    database.transaction(async (tx) => {
      await store.snapshot(tx);
      await store.touch(tx, ALBUM);
    }),
  ).rejects.toMatchObject({ code: "25006" });
});
