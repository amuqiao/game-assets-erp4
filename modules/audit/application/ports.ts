// Ports of the audit module: the retention settings store and the export snapshot, both implemented in
// infrastructure/ (SQL lives there only). The records themselves are read and deleted through the platform's query
// functions (`audit.records` is the platform's table, ADR-0021 §1).
import type { Tx } from "@erp4/platform";

export interface SettingsStore {
  /** The game's retention in days; undefined without a row (records kept for ever). */
  get(tx: Tx, gameId: string): Promise<number | undefined>;
  /** Writes the row (insert or replace). */
  put(tx: Tx, gameId: string, retentionDays: number, now: Date): Promise<void>;
  remove(tx: Tx, gameId: string): Promise<void>;
  /** Serialises writers of one game's setting (also the first one, which has no row to lock yet). */
  lockForWrite(tx: Tx, gameId: string): Promise<void>;
}

/** How long the export's statements and its idle waits (a slow client) may take before PostgreSQL ends them. */
export interface SnapshotLimits {
  readonly statement_timeout_ms: number;
  readonly idle_timeout_ms: number;
}

export interface ExportSnapshot {
  /**
   * Runs `work` as the snapshot: first `SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY` (it must be the
   * transaction's first statement; the count and every batch then see one snapshot), then the statement and
   * idle-in-transaction timeouts for this transaction. PostgreSQL ending the session (an idle timeout while the client
   * reads slowly) fails `work` with that error instead of surfacing as an unhandled connection error.
   */
  run<T>(tx: Tx, limits: SnapshotLimits, work: () => Promise<T>): Promise<T>;
}
