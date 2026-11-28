import { createTestDatabase, type TestDatabase } from "@erp4/testkit";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { connOf } from "../../src/connection/index.ts";
import { createDatabase, type Database } from "../../src/db/database.ts";
import { eachInSavepoint, savepoint } from "../../src/db/savepoint.ts";
import type { Tx } from "../../src/db/tx.ts";

let testDb: TestDatabase;
let database: Database;

beforeAll(async () => {
  testDb = await createTestDatabase();
  database = createDatabase({ url: testDb.url, poolMax: 4 });
  await database.transaction(async (tx) => {
    await connOf(tx).db.execute(sql`CREATE TABLE notes (id int PRIMARY KEY, body text NOT NULL)`);
  });
});

afterAll(async () => {
  await database.close();
  await testDb.drop();
});

beforeEach(async () => {
  await database.transaction(async (tx) => {
    await connOf(tx).db.execute(sql`TRUNCATE notes`);
  });
});

const insert = (tx: Tx, id: number, body = `note ${id}`) =>
  connOf(tx).db.execute(sql`INSERT INTO notes (id, body) VALUES (${id}, ${body})`);

async function ids(): Promise<number[]> {
  return database.transaction(async (tx) => {
    const result = await connOf(tx).db.execute<{ id: number }>(sql`SELECT id FROM notes ORDER BY id`);
    return result.rows.map((row) => row.id);
  });
}

describe("transaction", () => {
  test("commits what the work wrote and returns its value", async () => {
    const value = await database.transaction(async (tx) => {
      await insert(tx, 1);
      return "done";
    });
    expect(value).toBe("done");
    expect(await ids()).toEqual([1]);
  });

  test("rolls back everything when the work throws, and rethrows the same error", async () => {
    const failure = new Error("boom");
    await expect(
      database.transaction(async (tx) => {
        await insert(tx, 1);
        throw failure;
      }),
    ).rejects.toBe(failure);
    expect(await ids()).toEqual([]);
  });

  test("a constraint violation rolls the transaction back", async () => {
    await expect(
      database.transaction(async (tx) => {
        await insert(tx, 1);
        await insert(tx, 1);
      }),
    ).rejects.toThrow();
    expect(await ids()).toEqual([]);
  });

  test("the handle is unusable once the transaction has ended", async () => {
    let leaked: Tx | undefined;
    await database.transaction(async (tx) => {
      leaked = tx;
    });
    expect(() => connOf(leaked as Tx)).toThrow("already ended");
    expect(() => connOf({} as Tx)).toThrow("Unknown transaction handle");
  });

  test("Drizzle inside a transaction cannot open its own transaction", async () => {
    await database.transaction(async (tx) => {
      const db = connOf(tx).db as unknown as Record<string, unknown>;
      expect(() => db.transaction).toThrow("savepoint");
      expect(() => db.$client).toThrow("savepoint");
    });
  });

  test("connOf exposes the transaction's pg client: its writes are part of the same transaction", async () => {
    await expect(
      database.transaction(async (tx) => {
        await connOf(tx).client.query("INSERT INTO notes (id, body) VALUES (7, 'raw')");
        throw new Error("abort");
      }),
    ).rejects.toThrow("abort");
    expect(await ids()).toEqual([]);
  });

  test("returns its connection to the pool after both commit and rollback", async () => {
    for (let i = 0; i < 6; i += 1) {
      await database.transaction(async (tx) => insert(tx, i));
      await database.transaction(async () => Promise.reject(new Error("x"))).catch(() => undefined);
    }
    expect(database.pool.totalCount).toBeLessThanOrEqual(4);
    expect(database.pool.idleCount).toBe(database.pool.totalCount);
  });
});

describe("savepoint", () => {
  test("a failing savepoint rolls back only its own writes", async () => {
    await database.transaction(async (tx) => {
      await insert(tx, 1);
      await expect(
        savepoint(tx, async () => {
          await insert(tx, 2);
          throw new Error("item failed");
        }),
      ).rejects.toThrow("item failed");
      await insert(tx, 3);
    });
    expect(await ids()).toEqual([1, 3]);
  });

  test("savepoints nest", async () => {
    await database.transaction(async (tx) => {
      await savepoint(tx, async () => {
        await insert(tx, 1);
        await savepoint(tx, async () => insert(tx, 2)).catch(() => undefined);
        await savepoint(tx, async () => {
          await insert(tx, 3);
          throw new Error("inner");
        }).catch(() => undefined);
      });
    });
    expect(await ids()).toEqual([1, 2]);
  });

  test("a savepoint after a database error recovers the transaction", async () => {
    await database.transaction(async (tx) => {
      await insert(tx, 1);
      await expect(savepoint(tx, () => insert(tx, 1))).rejects.toThrow();
      await insert(tx, 2);
    });
    expect(await ids()).toEqual([1, 2]);
  });

  test("eachInSavepoint gives one outcome per item; failed items leave no writes", async () => {
    const outcomes = await database.transaction((tx) =>
      eachInSavepoint(tx, [1, 2, 2, 4], async (id, index) => {
        await insert(tx, id);
        return index;
      }),
    );
    expect(outcomes.map((o) => o.ok)).toEqual([true, true, false, true]);
    expect(outcomes[0]).toEqual({ ok: true, value: 0 });
    expect(await ids()).toEqual([1, 2, 4]);
  });
});
