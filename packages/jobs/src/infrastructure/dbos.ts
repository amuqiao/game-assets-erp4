// DBOS wiring (ADR-0014 §1, §8): the system tables live in schema `dbos` of the business database; one fixed application
// version so a restarted worker running changed code still recovers its workflows (the code fingerprint then fails
// them with JOB_BASIS_CHANGED); one fixed executor id per worker process (single worker, roadmap 待议).
//
// Banned on purpose (ADR-0015 §6, M1 conclusion): resume, fork and rewind of workflows. A canceled workflow must never
// run again; the unit test `dbos-bans.test.ts` keeps them out of this package.
import { DBOS, DBOSClient, Error as DBOSErrors, type DLogger } from "@dbos-inc/dbos-sdk";
import type { Logger } from "@erp4/platform";
import pg from "pg";

export const DBOS_SCHEMA = "dbos";
export const APPLICATION_VERSION = "erp4-1";
export const ATTEMPT_WORKFLOW = "erp4.job_attempt";
export const TICK_WORKFLOW = "erp4.engine_tick";
export const TICK_SCHEDULE = "erp4.engine_minute";

export { DBOS, DBOSClient };

/** DBOS's own messages go to the process logger. */
export function dbosLogger(logger: Logger): DLogger {
  const log = logger.child({ component: "dbos" });
  return {
    info: (entry) => log.info(String(entry)),
    debug: (entry) => log.debug(String(entry)),
    warn: (entry) => log.warn(String(entry)),
    error: (entry, metadata) =>
      log.error(
        entry instanceof Error ? { err: entry } : metadata?.error === undefined ? {} : { err: metadata.error },
        String(entry),
      ),
  };
}

export interface DbosOptions {
  readonly applicationName: string;
  readonly databaseUrl: string;
  readonly pool: pg.Pool;
  readonly executorId: string;
  readonly logger: Logger;
}

export function configureDbos(options: DbosOptions): void {
  DBOS.setConfig({
    name: options.applicationName,
    systemDatabaseUrl: options.databaseUrl,
    systemDatabasePool: options.pool,
    systemDatabaseSchemaName: DBOS_SCHEMA,
    applicationVersion: APPLICATION_VERSION,
    executorID: options.executorId,
    logger: dbosLogger(options.logger),
    runAdminServer: false,
  });
}

/** A client for enqueueing in the caller's transaction, canceling and reading workflow status (api and worker). */
export function createDbosClient(options: Omit<DbosOptions, "executorId">): Promise<DBOSClient> {
  return DBOSClient.create({
    systemDatabaseUrl: options.databaseUrl,
    systemDatabasePool: options.pool,
    systemDatabaseSchemaName: DBOS_SCHEMA,
    applicationName: options.applicationName,
    logger: dbosLogger(options.logger),
  });
}

/** DBOS errors keep the name "Error", so cancellation is recognised by class. */
export function isWorkflowCancelled(error: unknown): boolean {
  return error instanceof DBOSErrors.DBOSWorkflowCancelledError;
}

/** DBOS statuses of a workflow that will still run (or is running). */
export const ACTIVE_WORKFLOW_STATUSES = ["PENDING", "ENQUEUED", "DELAYED"] as const;

export const SYSTEM_POOL_MAX = 10;

/** DBOS's own pool; a pool error (a dropped idle connection) is logged, not thrown into the process. */
export function createSystemPool(databaseUrl: string, max: number, logger: Logger): pg.Pool {
  const pool = new pg.Pool({ connectionString: databaseUrl, max, application_name: "erp4_dbos" });
  const log = logger.child({ component: "dbos_pool" });
  pool.on("error", (err) => log.error({ err }, "dbos system pool connection error"));
  return pool;
}
