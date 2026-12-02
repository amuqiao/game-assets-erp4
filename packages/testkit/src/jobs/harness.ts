// An engine against a test database, with the fixture types: schema, probe, a recording audit, submit and wait helpers.
// DBOS is a per-process singleton, so a test file launches at most one worker; a second process (crash tests) runs
// `worker-process.ts`.

import {
  type AnyJobType,
  createJobEngine,
  JOBS_ERRORS,
  type JobEngine,
  type JobEngineOptions,
  type JobState,
  type JobView,
  type MaintenanceScanner,
  type QueueDeclaration,
  type SubmitRequest,
} from "@erp4/jobs";
import {
  type Audit,
  type AuditEntry,
  createDatabase,
  createErrorRegistry,
  createLogger,
  createS3Storage,
  type Database,
  type ErrorRegistry,
  type Logger,
  PLATFORM_ERRORS,
  runInContext,
  type S3Storage,
  type S3StorageOptions,
} from "@erp4/platform";
import pg from "pg";
import { migrateDatabase, testServices, uniqueBucketName } from "../environment.ts";
import { createTestClock, type TestClock } from "./clock.ts";
import { FIXTURE_ERRORS, fixtureQueues, fixtureTypes } from "./fixtures.ts";
import { createProbe, FIXTURE_SQL, type Probe } from "./probe.ts";

/** Runs the migrations (the `jobs` schema with its trigger among them) and creates the fixture probe tables. */
export async function applyJobsSchema(databaseUrl: string): Promise<void> {
  await migrateDatabase(databaseUrl);
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query(FIXTURE_SQL);
  } finally {
    await client.end();
  }
}

export function fixtureErrorRegistry(): ErrorRegistry {
  return createErrorRegistry([...PLATFORM_ERRORS, ...JOBS_ERRORS, ...FIXTURE_ERRORS]);
}

/** An audit port that keeps entries in memory (the audit table is the platform's; its writing is tested there). */
export function recordingAudit(): Audit & { readonly entries: AuditEntry[] } {
  const entries: AuditEntry[] = [];
  return {
    entries,
    async record(_tx, entry) {
      entries.push(entry);
    },
  };
}

export interface EngineParts {
  readonly database: Database;
  readonly probe: Probe;
  readonly clock: TestClock;
  readonly engine: JobEngine;
  readonly audit: Audit & { readonly entries: AuditEntry[] };
  /** The engine's object storage: a bucket of its own, created by `ensureBucket()` in tests that write files. */
  readonly storage: S3Storage;
  /** What a worker in another process needs to reach the same bucket. */
  readonly storageOptions: S3StorageOptions;
}

/** A bucket of its own on the shared MinIO (inside the integration project, whose global setup provides it). */
export function testStorageOptions(): S3StorageOptions {
  return { ...testServices().s3, forcePathStyle: true, bucket: uniqueBucketName() };
}

export interface EnginePartsOptions {
  readonly databaseUrl: string;
  readonly codeVersion?: string;
  readonly types?: (defaults: AnyJobType[]) => AnyJobType[];
  readonly queues?: readonly QueueDeclaration[];
  /** Defaults to a fresh bucket on the shared MinIO (`testStorageOptions`). */
  readonly storage?: S3StorageOptions;
  /** Connections of the business pool (and, until the engine has a pool of its own, DBOS's); default 20. */
  readonly poolMax?: number;
  /** The engine's logger; default: errors only. */
  readonly logger?: Logger;
  readonly engine?: Partial<Pick<JobEngineOptions, "recheckMs" | "executorId" | "computeThreads" | "minuteSchedule">>;
  /** The minute task's scanners, registered with the types (ADR-0014 §7). */
  readonly scanners?: readonly MaintenanceScanner[];
}

/** The engine over the fixture types, frozen (not connected, not launched). */
export function createFixtureEngine(options: EnginePartsOptions): EngineParts {
  const database = createDatabase({
    url: options.databaseUrl,
    poolMax: options.poolMax ?? 20,
    logger: createLogger({ level: "fatal" }),
  });
  const probe = createProbe(options.databaseUrl);
  const audit = recordingAudit();
  const clock = createTestClock();
  const storageOptions = options.storage ?? testStorageOptions();
  const storage = createS3Storage(storageOptions);
  const defaults = fixtureTypes({
    probe,
    clock,
    ...(options.codeVersion === undefined ? {} : { codeVersion: options.codeVersion }),
  });
  const engine = createJobEngine({
    database,
    databaseUrl: options.databaseUrl,
    logger: options.logger ?? createLogger({ level: "error" }),
    audit,
    storage,
    applicationName: "erp4-test",
    queuePollingMs: 50,
    computeThreads: 2,
    clock,
    ...options.engine,
  });
  engine.register({
    types: options.types?.(defaults) ?? defaults,
    queues: options.queues ?? fixtureQueues(),
    scanners: options.scanners ?? [],
  });
  engine.freeze(fixtureErrorRegistry());
  return { database, probe, engine, audit, clock, storage, storageOptions };
}

export type Submission = Partial<Omit<SubmitRequest, "type" | "params">>;

/** Submits a Job in its own transaction, as the CLI would. */
export async function submit(
  engine: JobEngine,
  database: Database,
  type: string,
  params: unknown,
  extra: Submission = {},
) {
  return runInContext({ request_id: extra.request_id ?? "test-request", source: extra.source ?? "CLI" }, () =>
    database.transaction((tx) =>
      engine.admit(tx, { game_id: "example", source: "CLI", request_id: "test-request", ...extra, type, params }),
    ),
  );
}

export async function readJob(engine: JobEngine, database: Database, jobId: string): Promise<JobView> {
  const view = await database.transaction((tx) => engine.readJob(tx, jobId));
  if (view === undefined) throw new Error(`Job ${jobId} does not exist`);
  return view;
}

/**
 * Slow CI machines made 20 s too short; a timeout that is still reached is then a real hang, and `treeDiagnostics`
 * says where (ADR-0015 §8).
 */
export const WAIT_TIMEOUT_MS = 90_000;

/** Every node of the tree: its Job state and the DBOS status of its attempts' workflows (one per line). */
async function treeDiagnostics(database: Database, rootId: string): Promise<string> {
  try {
    const { rows } = await database.pool.query<Record<string, unknown>>(
      `SELECT j.id, j.type, j.call_key, j.state AS job_state, a.attempt, a.state AS attempt_state,
              w.status AS dbos_status, w.queue_name, w.priority AS dbos_priority
         FROM jobs.jobs j
         LEFT JOIN jobs.attempts a ON a.job_id = j.id
         LEFT JOIN dbos.workflow_status w ON w.workflow_uuid = a.id::text
        WHERE j.id = $1 OR j.root_job_id = $1
        ORDER BY j.created_at, a.attempt`,
      [rootId],
    );
    return rows.map((row) => JSON.stringify(row)).join("\n");
  } catch (error) {
    return `(diagnostics unavailable: ${error instanceof Error ? error.message : String(error)})`;
  }
}

/** Polls until the Job satisfies `until` (a state or a predicate); fails with the last view after `timeoutMs`. */
export async function waitForJob(
  engine: JobEngine,
  database: Database,
  jobId: string,
  until: JobState | readonly JobState[] | ((job: JobView) => boolean),
  timeoutMs = WAIT_TIMEOUT_MS,
): Promise<JobView> {
  const matches =
    typeof until === "function"
      ? until
      : (job: JobView) => (typeof until === "string" ? [until] : until).includes(job.state);
  const started = Date.now();
  for (;;) {
    const job = await readJob(engine, database, jobId);
    if (matches(job)) return job;
    if (Date.now() - started > timeoutMs)
      throw new Error(
        `Job ${jobId} did not reach the expected state in ${timeoutMs} ms: ${JSON.stringify(job)}\n` +
          `tree (slow or stuck? a QUEUED/PENDING node nobody dequeues is stuck):\n${await treeDiagnostics(database, jobId)}`,
      );
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** Polls an async condition until it holds. */
export async function waitUntil(
  condition: () => Promise<boolean> | boolean,
  timeoutMs = 20_000,
  what = "condition",
): Promise<void> {
  const started = Date.now();
  while (!(await condition())) {
    if (Date.now() - started > timeoutMs) throw new Error(`${what} did not hold in ${timeoutMs} ms`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** Runs `work` as a CLI request (the context audited commands need). */
export function asClient<T>(work: () => Promise<T>): Promise<T> {
  return runInContext({ request_id: "test-request", source: "CLI" }, work);
}
