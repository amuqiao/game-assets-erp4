// The Job engine (ADR-0014, ADR-0015): built from the assembled Job types and queues. The api process `connect`s (a
// DBOS client for admission, cancel and retry); the worker process `launchWorker`s (DBOS with the single wrapper
// workflow, the minute schedule, the LISTEN connection and the thread pool). DBOS is a per-process singleton: one
// launched engine per process.
import type { Audit, Database, ErrorRegistry, Logger, Tx } from "@erp4/platform";
import { type Admitted, admit, type Prepared, prepare, type SubmitRequest } from "./application/admission.ts";
import * as commands from "./application/commands.ts";
import type { EngineCore } from "./application/core.ts";
import {
  heartbeat,
  type MaintenanceScanner,
  type ReconcileReport,
  reconcile,
  runScanners,
} from "./application/maintenance.ts";
import { type AttemptView, type JobView, readAttempts, readJob } from "./application/queries.ts";
import { createRuntime } from "./application/runtime.ts";
import type { AnyJobType, QueueDeclaration } from "./contract/define.ts";
import { fingerprintOf } from "./domain/fingerprint.ts";
import { JobRegistryError, registryProblems } from "./domain/registry-check.ts";
import { createComputePool } from "./infrastructure/compute.ts";
import {
  ATTEMPT_WORKFLOW,
  configureDbos,
  createDbosClient,
  DBOS,
  DBOS_SCHEMA,
  type DBOSClient,
  TICK_SCHEDULE,
  TICK_WORKFLOW,
} from "./infrastructure/dbos.ts";
import { startJobSignals } from "./infrastructure/signals.ts";

export interface JobEngineOptions {
  readonly database: Database;
  /** The same database as `database` (DBOS system tables live in its `dbos` schema, ADR-0016 §1). */
  readonly databaseUrl: string;
  readonly errors: ErrorRegistry;
  readonly types: readonly AnyJobType[];
  readonly queues: readonly QueueDeclaration[];
  readonly logger: Logger;
  readonly audit: Audit;
  /** Scopes workflows, queues and schedules in the DBOS tables; api and worker must agree. */
  readonly applicationName?: string;
  /** Fixed per worker so a restarted worker recovers its own workflows (single worker, roadmap 待议). */
  readonly executorId?: string;
  readonly computeThreads?: number;
  /** The coarse re-check of a waiting orchestration (ADR-0015 §2: 30 s). */
  readonly recheckMs?: number;
  readonly scanners?: readonly MaintenanceScanner[];
  /** DBOS queue polling floor; tests lower it. */
  readonly queuePollingMs?: number;
  readonly now?: () => Date;
}

export interface JobEngine {
  /** The `validate_only` path: the same validation as `admit`, no writes, no enqueue (ADR-0008 §4). */
  validate(request: SubmitRequest): Prepared;
  /** Admission in the caller's transaction; replays a same-key same-params submission. */
  admit(tx: Tx, request: SubmitRequest): Promise<Admitted>;
  cancel(jobId: string): Promise<void>;
  /** Returns the root that got a new attempt. */
  retry(jobId: string, nodeJobId?: string): Promise<string>;
  setHandled(jobId: string, handled: boolean): Promise<void>;
  readJob(tx: Tx, jobId: string): Promise<JobView | undefined>;
  readAttempts(tx: Tx, jobId: string): Promise<AttemptView[]>;
  /** api process: the DBOS client. */
  connect(): Promise<void>;
  /** worker process: DBOS, queues, the minute schedule, signals and the thread pool. */
  launchWorker(): Promise<void>;
  /** The minute task's work, callable directly (tests, start-up). */
  runMaintenance(): Promise<ReconcileReport>;
  /** Workflow ids of attempts running in this process. */
  inFlight(): readonly string[];
  shutdown(): Promise<void>;
}

/** Creates the DBOS system schema (start-up task, before api and worker start). */
export async function migrateEngine(databaseUrl: string): Promise<void> {
  await DBOS.migrate(databaseUrl, { schemaName: DBOS_SCHEMA });
}

export function createJobEngine(options: JobEngineOptions): JobEngine {
  const problems = registryProblems(options.types, options.queues, (code) => options.errors.get(code) !== undefined);
  if (problems.length > 0) throw new JobRegistryError(problems);
  const applicationName = options.applicationName ?? "erp4";
  const executorId = options.executorId ?? "erp4-worker";
  let client: DBOSClient | undefined;
  const core: EngineCore = {
    database: options.database,
    errors: options.errors,
    types: new Map(options.types.map((t) => [t.type, t])),
    queues: new Map(options.queues.map((q) => [q.name, q])),
    fingerprints: new Map(options.types.map((t) => [t.type, fingerprintOf(t)])),
    logger: options.logger,
    audit: options.audit,
    now: options.now ?? (() => new Date()),
    client: () => {
      if (client === undefined) throw new Error("The Job engine is not connected: call connect() or launchWorker()");
      return client;
    },
  };
  const dbosOptions = {
    applicationName,
    databaseUrl: options.databaseUrl,
    pool: options.database.pool,
    logger: options.logger,
  };
  let worker: { stop(): Promise<void>; inFlight(): readonly string[] } | undefined;

  const maintenance = async (): Promise<ReconcileReport> => {
    const report = await reconcile(core);
    await heartbeat(core, executorId);
    await runScanners(core, options.scanners ?? []);
    return report;
  };

  return {
    validate: (request) => prepare(core, request, "root"),
    admit: (tx, request) => admit(core, tx, request),
    cancel: (jobId) => commands.cancel(core, jobId),
    retry: (jobId, nodeJobId) => commands.retry(core, jobId, nodeJobId),
    setHandled: (jobId, handled) => commands.setHandled(core, jobId, handled),
    readJob: (tx, jobId) => readJob(core, tx, jobId),
    readAttempts: (tx, jobId) => readAttempts(tx, jobId),

    async connect() {
      client ??= await createDbosClient(dbosOptions);
    },

    async launchWorker() {
      if (worker !== undefined) throw new Error("The worker is already launched");
      const signals = await startJobSignals({ databaseUrl: options.databaseUrl, logger: options.logger });
      const compute = createComputePool(options.computeThreads ?? 2);
      const runtime = createRuntime({ core, signals, compute, recheckMs: options.recheckMs ?? 30_000 });
      configureDbos({ ...dbosOptions, executorId });
      DBOS.registerWorkflow((jobId: string, attempt: number) => runtime.runAttempt(jobId, attempt), {
        name: ATTEMPT_WORKFLOW,
      });
      const tick = DBOS.registerWorkflow(
        async (_scheduled: Date, _context: unknown) => {
          // Each part is its own step; a failing scanner is reported after the others ran (ADR-0014 §7 order).
          await DBOS.runStep(() => reconcile(core), { name: "reconcile" });
          await DBOS.runStep(() => heartbeat(core, executorId), { name: "heartbeat" });
          await DBOS.runStep(() => runScanners(core, options.scanners ?? []), { name: "scanners" });
        },
        { name: TICK_WORKFLOW },
      );
      try {
        await DBOS.launch();
        for (const queue of options.queues)
          await DBOS.registerQueue(queue.name, {
            ...(queue.globalConcurrency === undefined ? {} : { globalConcurrency: queue.globalConcurrency }),
            ...(queue.workerConcurrency === undefined ? {} : { workerConcurrency: queue.workerConcurrency }),
            ...(queue.partitionConcurrency === undefined ? {} : { partitionConcurrency: queue.partitionConcurrency }),
            ...(queue.rateLimit === undefined ? {} : { rateLimit: queue.rateLimit }),
            ...(options.queuePollingMs === undefined ? {} : { minPollingIntervalMs: options.queuePollingMs }),
            onConflict: "always_update",
          });
        // The only DBOS schedule; no backfill of missed minutes (ADR-0014 §7).
        await DBOS.applySchedules([{ scheduleName: TICK_SCHEDULE, workflowFn: tick, schedule: "* * * * *" }]);
        client ??= await createDbosClient(dbosOptions);
        await heartbeat(core, executorId);
      } catch (error) {
        await DBOS.shutdown({ deregister: true });
        await signals.close();
        await compute.close();
        throw error;
      }
      worker = {
        inFlight: runtime.inFlight,
        async stop() {
          await DBOS.shutdown({ deregister: true });
          await signals.close();
          await compute.close();
        },
      };
    },

    runMaintenance: maintenance,
    inFlight: () => worker?.inFlight() ?? [],

    async shutdown() {
      await worker?.stop();
      worker = undefined;
      await client?.destroy();
      client = undefined;
    },
  };
}
