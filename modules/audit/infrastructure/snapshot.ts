// The export's snapshot transaction (ADR-0021 §3, M5 审查): `database.transaction` takes no isolation argument, so the
// first statement sets REPEATABLE READ READ ONLY; then the statement and idle-in-transaction timeouts, local to this
// transaction (a stuck query or a client that stops reading cannot hold the snapshot open). When PostgreSQL ends the
// session between queries (the idle timeout while the export waits for a slow client), pg reports it as an `error`
// event on the checked-out client, which nothing else listens to while it is checked out: it is kept here and fails
// the export (the next query fails too), never left unhandled.
import { connOf } from "@erp4/platform/connection";
import { sql } from "drizzle-orm";
import type { ExportSnapshot } from "../application/ports.ts";

export function exportSnapshot(): ExportSnapshot {
  return {
    async run(tx, limits, work) {
      const { db, client } = connOf(tx);
      let lost: unknown;
      const onError = (error: unknown) => {
        lost ??= error;
      };
      client.on("error", onError);
      try {
        await db.execute(sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`);
        await db.execute(sql`SELECT set_config('statement_timeout', ${String(limits.statement_timeout_ms)}, true)`);
        await db.execute(
          sql`SELECT set_config('idle_in_transaction_session_timeout', ${String(limits.idle_timeout_ms)}, true)`,
        );
        const result = await work();
        if (lost !== undefined) throw lost;
        return result;
      } finally {
        client.off("error", onError);
      }
    },
  };
}
