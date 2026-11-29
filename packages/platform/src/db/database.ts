// The pg pool and transactions (ADR-0016): one transaction per entry (HTTP request, Job step, start-up task), READ
// COMMITTED, committed before the response. Drizzle is only the query builder over the transaction's connection.
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import type { Logger } from "../logging/logger.ts";
import type { Tx } from "./tx.ts";
import { bindTx, type TxDatabase, type TxState } from "./tx-state.ts";

export interface DatabaseOptions {
  readonly url: string;
  readonly poolMax: number;
  /** Where an idle connection's lost session is reported (see `createDatabase`). */
  readonly logger: Logger;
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
  const pool = new pg.Pool({ connectionString: options.url, max: options.poolMax });
  // An idle connection whose session PostgreSQL ends (restart, terminate, idle timeout) makes pg-pool emit `error` on
  // the pool after removing the client; with no listener that is an uncaught exception that ends the process. Nothing
  // is running on an idle connection, so the report is all there is to do: the pool opens a new one when needed.
  // (DBOS gets this pool as its `customPool` and does not listen to it.)
  pool.on("error", (error) => {
    options.logger.error({ event: "db.idle_connection_lost", err: error }, "an idle database connection was lost");
  });
  return databaseFromPool(pool);
}

export function databaseFromPool(pool: pg.Pool): Database {
  return {
    pool,
    async transaction<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      // While a client is checked out the pool does not listen to it: when PostgreSQL ends the session (terminated,
      // restarted, an idle-in-transaction timeout), pg reports it as `error` events on the client, which would be
      // uncaught. Listen from checkout to release (nothing awaits in between, as DBOS's `borrowClient` does) and fail
      // the transaction with that error: the work's later queries fail anyway, and work that queries no more must
      // not look committed.
      let lost: Error | undefined;
      const onError = (error: Error) => {
        lost ??= error;
      };
      client.on("error", onError);
      const tx = Object.freeze({}) as Tx;
      const state: TxState = { client, db: withoutTransaction(drizzle({ client })), savepoints: 0, open: true };
      bindTx(tx, state);
      let broken: Error | undefined;
      try {
        await client.query("BEGIN");
        const result = await work(tx);
        if (lost !== undefined) throw lost;
        await client.query("COMMIT");
        return result;
      } catch (error) {
        if (lost !== undefined) {
          // The session is gone (PostgreSQL rolled the transaction back): no ROLLBACK, discard the connection, and
          // report the session's error rather than the "not queryable" errors it caused.
          broken = lost;
          throw lost;
        }
        try {
          await client.query("ROLLBACK");
        } catch (rollbackError) {
          // Keep the original error; a connection whose rollback failed must not go back to the pool.
          broken = rollbackError instanceof Error ? rollbackError : new Error(String(rollbackError));
        }
        // A session that ended under a running query failed that query first: its error is the work's error.
        throw error;
      } finally {
        state.open = false;
        client.removeListener("error", onError);
        client.release(broken ?? lost);
      }
    },
    async close() {
      await pool.end();
    },
  };
}
