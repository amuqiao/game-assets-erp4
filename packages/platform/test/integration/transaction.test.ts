import { createTestDatabase, type TestDatabase } from "@erp4/testkit";
import { waitUntil } from "@erp4/testkit/jobs";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { connOf } from "../../src/connection/index.ts";
import { createDatabase, type Database } from "../../src/db/database.ts";
import { eachInSavepoint, savepoint } from "../../src/db/savepoint.ts";
import type { Tx } from "../../src/db/tx.ts";
import { createLogger } from "../../src/logging/logger.ts";

let testDb: TestDatabase;
let database: Database;

beforeAll(async () => {
  testDb = await createTestDatabase();
  database = createDatabase({ url: testDb.url, poolMax: 4, logger: createLogger({ level: "fatal" }) });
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

describe("the session ends while the transaction holds its connection", () => {
  /**
   * Ends the transaction's backend from another session and waits until pg has seen the socket close: pg then reports
   * it as `error` events on the checked-out client (the pool listens only to idle clients), between two queries.
   */
  async function terminate(tx: Tx): Promise<void> {
    const { client } = connOf(tx);
    const { rows } = await client.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
    const ended = new Promise((resolve) => client.once("end", resolve));
    const admin = await database.pool.connect();
    try {
      await admin.query("SELECT pg_terminate_backend($1)", [rows[0]?.pid]);
    } finally {
      admin.release();
    }
    await ended;
  }

  test("work that queries no more: the transaction fails with the session's error, nothing is committed", async () => {
    await expect(
      database.transaction(async (tx) => {
        await insert(tx, 1);
        await terminate(tx);
        return "done";
      }),
    ).rejects.toMatchObject({ code: "57P01" });
    expect(await ids()).toEqual([]);
  });

  test("work that queries again fails, the transaction fails with the session's error", async () => {
    await expect(
      database.transaction(async (tx) => {
        await terminate(tx);
        await insert(tx, 2);
      }),
    ).rejects.toMatchObject({ code: "57P01" });
    expect(await ids()).toEqual([]);
  });

  test("the dead connection is discarded: the pool serves the next transactions", async () => {
    await database
      .transaction(async (tx) => {
        await terminate(tx);
      })
      .catch(() => undefined);
    for (let i = 0; i < 5; i += 1) await database.transaction(async (tx) => insert(tx, i));
    expect(await ids()).toEqual([0, 1, 2, 3, 4]);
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

describe("an idle pooled connection whose session PostgreSQL ends", () => {
  test("is logged and dropped by the pool instead of crashing the process", async () => {
    const lines: Record<string, unknown>[] = [];
    const destination = { write: (line: string) => void lines.push(JSON.parse(line) as Record<string, unknown>) };
    const logged = createDatabase({
      url: testDb.url,
      poolMax: 2,
      logger: createLogger({ level: "error", destination }),
    });
    try {
      // A transaction leaves its connection idle in the pool; its backend is then terminated from another connection.
      const pid = await logged.transaction(async (tx) => {
        const result = await connOf(tx).db.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`);
        return result.rows[0]?.pid;
      });
      expect(logged.pool.idleCount).toBe(1);
      await database.transaction(async (tx) => {
        await connOf(tx).db.execute(sql`SELECT pg_terminate_backend(${pid})`);
      });
      await waitUntil(async () => lines.some((line) => line.event === "db.idle_connection_lost"), 5_000, "logged");
      expect(logged.pool.idleCount).toBe(0);
      // The pool keeps serving: a new connection replaces the lost one.
      expect(await logged.transaction(async () => "still serving")).toBe("still serving");
    } finally {
      await logged.close();
    }
  });
});
