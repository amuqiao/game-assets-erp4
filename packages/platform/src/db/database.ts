// The pg pool and transactions (ADR-0016): one transaction per entry (HTTP request, Job step, start-up task), READ
// COMMITTED, committed before the response. Drizzle is only the query builder over the transaction's connection.
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import type { Tx } from "./tx.ts";
import { bindTx, type TxDatabase, type TxState } from "./tx-state.ts";

export interface DatabaseOptions {
  readonly url: string;
  readonly poolMax: number;
}

export interface Database {
  /** The pool, for libraries that manage their own connections on the same database (DBOS) and health checks. */
  readonly pool: pg.Pool;
  /**
   * Opens a transaction, runs `work` and commits; rolls back and rethrows when `work` throws. Entry points only: use
   * cases and repositories receive the `Tx` and never open one.
   */
  transaction<T>(work: (tx: Tx) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

function withoutTransaction(db: NodePgDatabase): TxDatabase {
  return new Proxy(db, {
    get(target, property, receiver) {
      if (property === "transaction" || property === "$client")
        throw new Error(`connOf(tx).db.${String(property)} is not available; nest with savepoint(tx, work)`);
      return Reflect.get(target, property, receiver);
    },
  });
}

export function createDatabase(options: DatabaseOptions): Database {
  return databaseFromPool(new pg.Pool({ connectionString: options.url, max: options.poolMax }));
}

export function databaseFromPool(pool: pg.Pool): Database {
  return {
    pool,
    async transaction<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      const tx = Object.freeze({}) as Tx;
      const state: TxState = { client, db: withoutTransaction(drizzle({ client })), savepoints: 0, open: true };
      bindTx(tx, state);
      let broken: Error | undefined;
      try {
        await client.query("BEGIN");
        const result = await work(tx);
        await client.query("COMMIT");
        return result;
      } catch (error) {
        try {
          await client.query("ROLLBACK");
        } catch (rollbackError) {
          // Keep the original error; a connection whose rollback failed must not go back to the pool.
          broken = rollbackError instanceof Error ? rollbackError : new Error(String(rollbackError));
        }
        throw error;
      } finally {
        state.open = false;
        client.release(broken);
      }
    },
    async close() {
      await pool.end();
    },
  };
}
