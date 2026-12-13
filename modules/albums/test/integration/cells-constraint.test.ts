// The storage backstop of 「同册一件只占一格」 (ADR-0026 §1–§2): `cells_album_item UNIQUE (album_id, item_id)
// DEFERRABLE INITIALLY IMMEDIATE`, and the composite foreign key that keeps a cell's redundant `album_id` equal to its
// slot's. A swap passes when the constraint is deferred in the transaction; switching it back to IMMEDIATE checks at
// once and raises 23505 (what `:set-cells` and `:apply-plan` catch in a savepoint and map to a 409 conflict).
import { randomUUID } from "node:crypto";
import { createTestDatabase, migrateDatabase, type TestDatabase } from "@erp4/testkit";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";

let testDb: TestDatabase;
let client: pg.Client;

const ALBUM = randomUUID();
const OTHER_ALBUM = randomUUID();
const SLOT = randomUUID();
const OTHER_SLOT = randomUUID();
const [CELL_A, CELL_B, CELL_C] = [randomUUID(), randomUUID(), randomUUID()];
const [ITEM_1, ITEM_2] = [randomUUID(), randomUUID()];

beforeAll(async () => {
  testDb = await createTestDatabase();
  await migrateDatabase(testDb.url);
  client = new pg.Client({ connectionString: testDb.url });
  await client.connect();
  const now = new Date();
  for (const [album, slot] of [
    [ALBUM, SLOT],
    [OTHER_ALBUM, OTHER_SLOT],
  ]) {
    await client.query(
      `INSERT INTO albums.albums (id, game_id, name, exporter, state, created_at, updated_at) VALUES ($1, 'cards', '册', 'zip', 'DRAFT', $2, $2)`,
      [album, now],
    );
    await client.query(
      `INSERT INTO albums.slots (id, album_id, name, position, target) VALUES ($1, $2, '第 1 位', 0, '第 1 位')`,
      [slot, album],
    );
  }
  for (const [ordinal, cell] of [CELL_A, CELL_B, CELL_C].entries())
    await client.query(
      `INSERT INTO albums.cells (id, album_id, slot_id, product_id, item_id, ordinal) VALUES ($1, $2, $3, 'card', NULL, $4)`,
      [cell, ALBUM, SLOT, ordinal],
    );
});

afterAll(async () => {
  await client.end();
  await testDb.drop();
});

beforeEach(async () => {
  await client.query("UPDATE albums.cells SET item_id = NULL");
  await client.query("UPDATE albums.cells SET item_id = $1 WHERE id = $2", [ITEM_1, CELL_A]);
  await client.query("UPDATE albums.cells SET item_id = $1 WHERE id = $2", [ITEM_2, CELL_B]);
});

const itemsOf = async () =>
  (
    await client.query<{ id: string; item_id: string | null }>(
      "SELECT id, item_id FROM albums.cells WHERE album_id = $1 ORDER BY ordinal",
      [ALBUM],
    )
  ).rows.map((r) => [r.id, r.item_id]);

/** The SQLSTATE a statement fails with. */
async function failure(statement: () => Promise<unknown>): Promise<{ code?: string; constraint?: string }> {
  try {
    await statement();
  } catch (error) {
    return error as { code?: string; constraint?: string };
  }
  throw new Error("expected the statement to fail");
}

test("a swap inside one transaction passes once the constraint is deferred", async () => {
  await client.query("BEGIN");
  await client.query("SET CONSTRAINTS albums.cells_album_item DEFERRED");
  await client.query("UPDATE albums.cells SET item_id = $1 WHERE id = $2", [ITEM_2, CELL_A]);
  await client.query("UPDATE albums.cells SET item_id = $1 WHERE id = $2", [ITEM_1, CELL_B]);
  await client.query("COMMIT");
  expect(await itemsOf()).toEqual([
    [CELL_A, ITEM_2],
    [CELL_B, ITEM_1],
    [CELL_C, null],
  ]);
});

test("without deferring, the intermediate state of a swap is refused at once (initially immediate)", async () => {
  await client.query("BEGIN");
  const error = await failure(() =>
    client.query("UPDATE albums.cells SET item_id = $1 WHERE id = $2", [ITEM_2, CELL_A]),
  );
  await client.query("ROLLBACK");
  expect(error).toMatchObject({ code: "23505", constraint: "cells_album_item" });
});

test("switching back to IMMEDIATE checks the deferred writes now and raises 23505 inside the savepoint", async () => {
  await client.query("BEGIN");
  await client.query("SET CONSTRAINTS albums.cells_album_item DEFERRED");
  await client.query("UPDATE albums.cells SET item_id = $1 WHERE id = $2", [ITEM_1, CELL_C]);
  await client.query("SAVEPOINT check_cells");
  const error = await failure(() => client.query("SET CONSTRAINTS albums.cells_album_item IMMEDIATE"));
  await client.query("ROLLBACK TO SAVEPOINT check_cells");
  // The transaction is still usable after the savepoint rollback; the caller answers 409 and rolls back.
  await client.query("ROLLBACK");
  expect(error).toMatchObject({ code: "23505", constraint: "cells_album_item" });
  expect(await itemsOf()).toEqual([
    [CELL_A, ITEM_1],
    [CELL_B, ITEM_2],
    [CELL_C, null],
  ]);
});

test("empty cells never collide, and the same item may sit in another album", async () => {
  await client.query("UPDATE albums.cells SET item_id = NULL WHERE album_id = $1", [ALBUM]);
  await client.query(
    `INSERT INTO albums.cells (id, album_id, slot_id, product_id, item_id, ordinal) VALUES ($1, $2, $3, 'card', $4, 0)`,
    [randomUUID(), OTHER_ALBUM, OTHER_SLOT, ITEM_1],
  );
  await client.query("UPDATE albums.cells SET item_id = $1 WHERE id = $2", [ITEM_1, CELL_A]);
  expect((await itemsOf()).filter(([, item]) => item === null)).toHaveLength(2);
});

test("a cell's album_id must be its slot's (composite foreign key)", async () => {
  const error = await failure(() =>
    client.query(
      `INSERT INTO albums.cells (id, album_id, slot_id, product_id, item_id, ordinal) VALUES ($1, $2, $3, 'card', NULL, 9)`,
      [randomUUID(), OTHER_ALBUM, SLOT],
    ),
  );
  expect(error).toMatchObject({ code: "23503", constraint: "cells_slot_album_fk" });
});
