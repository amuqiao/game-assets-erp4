// Y1 `GET /api/system-status` (ADR-0022 §4): each component reports its own status and a failing one is DOWN, never an
// error response. Each probe's failure is logged with its cause; the response says only UP / DOWN.

import type { JobEngine } from "@erp4/jobs";
import { journal, MIGRATIONS_TABLE } from "@erp4/migrations";
import type { ComponentStatus, Database, Logger, ProcessConfigIssue } from "@erp4/platform";
import type pg from "pg";

/** The minute task writes the heartbeat (ADR-0014 §7); three missed minutes mean the worker is down. */
export const HEARTBEAT_STALE_MS = 3 * 60_000;

export interface SystemStatus {
  readonly database: { readonly status: ComponentStatus; readonly migration_version: string | null };
  readonly object_storage: { readonly status: ComponentStatus };
  readonly worker: { readonly status: ComponentStatus; readonly last_heartbeat_at: string | null };
  readonly play_gateway: { readonly status: ComponentStatus; readonly address: string | null };
  readonly config_issues: { readonly code: string; readonly title: string; readonly detail: string | null }[];
}

export interface SystemStatusDeps {
  readonly database: Database;
  readonly storage: { ping(): Promise<void> };
  readonly jobs: Pick<JobEngine, "workerHeartbeats">;
  readonly logger: Logger;
  /** Process-level configuration issues found at start-up (`loadConfig(...).issues`); none when omitted. */
  readonly configIssues?: readonly ProcessConfigIssue[];
  /** The LAN play listener (ADR-0029 §4): DISABLED with no address when it is not configured. */
  readonly playGateway?: () => SystemStatus["play_gateway"];
  readonly now?: () => Date;
}

/** Off: the LAN listener is not configured. */
const LAN_DISABLED: SystemStatus["play_gateway"] = { status: "DISABLED", address: null };

/** The LAN listener's state: UP while its server listens, DOWN once it stopped; `address` is what phones open. */
export function lanGatewayStatus(server: { readonly listening: boolean }, publicUrl: string) {
  return (): SystemStatus["play_gateway"] => ({ status: server.listening ? "UP" : "DOWN", address: publicUrl });
}

async function probe<T>(logger: Logger, component: string, work: () => Promise<T>): Promise<T | Error> {
  try {
    return await work();
  } catch (error) {
    const failure = error instanceof Error ? error : new Error(String(error));
    logger.warn({ event: "system.component_down", component, err: failure }, `${component} is down`);
    return failure;
  }
}

/** The tag of the newest applied migration (the migrator records each migration's journal time). */
async function migrationVersion(pool: pg.Pool): Promise<string | null> {
  const result = await pool.query<{ created_at: string }>(
    `SELECT created_at FROM "${MIGRATIONS_TABLE.schema}"."${MIGRATIONS_TABLE.table}" ORDER BY created_at DESC LIMIT 1`,
  );
  const applied = result.rows[0];
  if (applied === undefined) return null;
  const entry = journal().find((e) => String(e.when) === String(applied.created_at));
  if (entry === undefined) throw new Error(`Applied migration ${applied.created_at} is not in this checkout's journal`);
  return entry.tag;
}

/** The newest heartbeat of any worker, read through the engine. */
async function lastHeartbeat(deps: SystemStatusDeps): Promise<Date | null> {
  const workers = await deps.database.transaction((tx) => deps.jobs.workerHeartbeats(tx));
  return workers.reduce<Date | null>(
    (last, w) => (last === null || w.heartbeat_at > last ? w.heartbeat_at : last),
    null,
  );
}

export function systemStatusProbe(deps: SystemStatusDeps): () => Promise<SystemStatus> {
  const now = deps.now ?? (() => new Date());
  return async () => {
    const [database, version, storage, heartbeat] = await Promise.all([
      probe(deps.logger, "database", () => deps.database.pool.query("SELECT 1")),
      probe(deps.logger, "migrations", () => migrationVersion(deps.database.pool)),
      probe(deps.logger, "object_storage", () => deps.storage.ping()),
      probe(deps.logger, "worker", () => lastHeartbeat(deps)),
    ]);
    const beat = heartbeat instanceof Error ? null : heartbeat;
    return {
      database: {
        status: database instanceof Error ? "DOWN" : "UP",
        migration_version: version instanceof Error ? null : version,
      },
      object_storage: { status: storage instanceof Error ? "DOWN" : "UP" },
      worker: {
        status: beat !== null && now().getTime() - beat.getTime() <= HEARTBEAT_STALE_MS ? "UP" : "DOWN",
        last_heartbeat_at: beat === null ? null : beat.toISOString(),
      },
      play_gateway: deps.playGateway?.() ?? LAN_DISABLED,
      config_issues: (deps.configIssues ?? []).map((issue) => ({ ...issue })),
    };
  };
}
