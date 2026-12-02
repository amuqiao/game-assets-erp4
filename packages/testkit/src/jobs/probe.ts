// What fixture Job types leave behind for tests to inspect: an event log and gates a test opens to let work go on.
// Plain tables in schema `fixture`, written with their own pool (not the engine's transactions).
import pg from "pg";

export const FIXTURE_SQL = `
CREATE SCHEMA fixture;
CREATE TABLE fixture.events (
  id serial PRIMARY KEY,
  job_id uuid NOT NULL,
  attempt integer NOT NULL,
  kind text NOT NULL,
  at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE fixture.gates (name text PRIMARY KEY);
`;

export interface FixtureEvent {
  readonly job_id: string;
  readonly attempt: number;
  readonly kind: string;
}

export interface Probe {
  record(jobId: string, attempt: number, kind: string): Promise<void>;
  /** Events in the order they happened, of one Job or all. */
  events(jobId?: string): Promise<FixtureEvent[]>;
  count(jobId: string, kind: string): Promise<number>;
  openGate(name: string): Promise<void>;
  /** Whether the gate is open now (no waiting). */
  isGateOpen(name: string): Promise<boolean>;
  /** Resolves once the gate is open; rejects when `signal` aborts. */
  waitGate(name: string, signal: AbortSignal): Promise<void>;
  close(): Promise<void>;
}

export function createProbe(databaseUrl: string): Probe {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 4 });
  return {
    async record(jobId, attempt, kind) {
      await pool.query("INSERT INTO fixture.events (job_id, attempt, kind) VALUES ($1, $2, $3)", [
        jobId,
        attempt,
        kind,
      ]);
    },
    async events(jobId) {
      const { rows } = await pool.query<FixtureEvent>(
        jobId === undefined
          ? "SELECT job_id, attempt, kind FROM fixture.events ORDER BY id"
          : "SELECT job_id, attempt, kind FROM fixture.events WHERE job_id = $1 ORDER BY id",
        jobId === undefined ? [] : [jobId],
      );
      return rows;
    },
    async count(jobId, kind) {
      const { rows } = await pool.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM fixture.events WHERE job_id = $1 AND kind = $2",
        [jobId, kind],
      );
      return rows[0]?.n ?? 0;
    },
    async openGate(name) {
      await pool.query("INSERT INTO fixture.gates (name) VALUES ($1) ON CONFLICT DO NOTHING", [name]);
    },
    async isGateOpen(name) {
      const { rows } = await pool.query("SELECT 1 FROM fixture.gates WHERE name = $1", [name]);
      return rows.length > 0;
    },
    async waitGate(name, signal) {
      for (;;) {
        signal.throwIfAborted();
        const { rows } = await pool.query("SELECT 1 FROM fixture.gates WHERE name = $1", [name]);
        if (rows.length > 0) return;
        await new Promise<void>((resolve, reject) => {
          const onAbort = () => {
            clearTimeout(timer);
            reject(signal.reason);
          };
          const timer = setTimeout(() => {
            signal.removeEventListener("abort", onAbort);
            resolve();
          }, 50);
          signal.addEventListener("abort", onAbort, { once: true });
        });
      }
    },
    async close() {
      await pool.end();
    },
  };
}
