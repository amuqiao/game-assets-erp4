// The storage rules of a manifest-bound album (ADR-0042 §10): `(game_id, manifest_pack)` is unique over the whole
// table, deleted albums included; pack and digest are both set or both null; a slot's state is ACTIVE or STALE.
import { randomUUID } from "node:crypto";
import { createTestDatabase, migrateDatabase, type TestDatabase } from "@erp4/testkit";
import pg from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";

let testDb: TestDatabase;
let client: pg.Client;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await migrateDatabase(testDb.url);
  client = new pg.Client({ connectionString: testDb.url });
  await client.connect();
});

afterAll(async () => {
  await client.end();
  await testDb.drop();
});

const insert = (game: string, pack: string | null, digest: string | null, deleted = false) =>
  client.query(
    `INSERT INTO albums.albums (id, game_id, name, exporter, manifest_pack, manifest_digest, state, created_at, updated_at, deleted_at)
     VALUES ($1, $2, '册', 'bead-bus2.skin', $3, $4, 'DRAFT', now(), now(), ${deleted ? "now()" : "NULL"})`,
    [randomUUID(), game, pack, digest],
  );

test("a pack key is unique per game over the whole table, deleted albums included", async () => {
  await insert("bus", "skin.toy", "d1", true);
  await expect(insert("bus", "skin.toy", "d2")).rejects.toMatchObject({ code: "23505" });
  await insert("other", "skin.toy", "d3");
  await insert("bus", null, null);
  await insert("bus", null, null);
});

test("pack and digest are both set or both null", async () => {
  await expect(insert("bus", "skin.half", null)).rejects.toMatchObject({ code: "23514" });
  await expect(insert("bus", null, "d")).rejects.toMatchObject({ code: "23514" });
});

test("a slot's state is ACTIVE or STALE", async () => {
  const album = randomUUID();
  await insert("bus", null, null);
  const [row] = (await client.query<{ id: string }>("SELECT id FROM albums.albums LIMIT 1")).rows;
  await expect(
    client.query(
      `INSERT INTO albums.slots (id, album_id, name, position, state, target) VALUES ($1, $2, 's', 0, 'GONE', 's')`,
      [randomUUID(), row?.id ?? album],
    ),
  ).rejects.toMatchObject({ code: "23514" });
});
