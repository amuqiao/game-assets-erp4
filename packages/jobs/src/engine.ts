// The Job engine (ADR-0014, ADR-0015). Created first (the host hands it to modules as the `jobs` service before they
// are built), then given the assembled Job types and queues with `register` and frozen with `freeze`, which runs the
// registry check; every other call throws until then. The api process `connect`s (a DBOS client for admission,
// cancel and retry); the worker process `launchWorker`s (DBOS with the single wrapper workflow, the minute schedule,
// the LISTEN connection and the thread pool). DBOS is a per-process singleton: one launched engine per process.
import type { Audit, Database, ErrorRegistry, GameData, ItemOutcome, Logger, ObjectStorage, Tx } from "@erp4/platform";
import type pg from "pg";
import {
  type Admitted,
  admit,
  checkDefinition,
  type DefinitionCheck,
  type SubmitRequest,
  validate,
} from "./application/admission.ts";
import * as commands from "./application/commands.ts";
import type { EngineCore } from "./application/core.ts";
import { type OpenedFile, openFile, type PurgeReport, purgeExpiredFiles } from "./application/files.ts";
import { jobsGameData } from "./application/game-data.ts";
import { heartbeat, type ReconcileReport, reconcile, runScanners } from "./application/maintenance.ts";
import { purgeTicks } from "./application/purge-ticks.ts";
import {
  type AttemptView,
  attemptSteps,
  inputHolders,
  type JobSummaryView,
  type JobView,
  jobSummaries,
  listJobs,
  readAttempts,
  readJob,
  readWorkerHeartbeats,
  type StepView,
  type WorkerHeartbeat,
} from "./application/queries.ts";
import { createRuntime } from "./application/runtime.ts";
import type { AnyJobType, MaintenanceScanner, QueueDeclaration } from "./contract/define.ts";
import { fingerprintOf } from "./domain/fingerprint.ts";
import { descendantTypes, JobRegistryError, registryProblems } from "./domain/registry-check.ts";
import { type EngineClock, systemClock } from "./infrastructure/clock.ts";
import { createComputePool } from "./infrastructure/compute.ts";
import {
  ATTEMPT_WORKFLOW,
  configureDbos,
  createDbosClient,
  createSystemPool,
  DBOS,
  DBOS_SCHEMA,
  type DBOSClient,
  SYSTEM_POOL_MAX,
  TICK_SCHEDULE,
  TICK_WORKFLOW,
} from "./infrastructure/dbos.ts";
import { type HealthSampler, startHealthSampler } from "./infrastructure/health.ts";
import { startJobSignals } from "./infrastructure/signals.ts";
import type { JobFilter, JobSort } from "./infrastructure/store.ts";

export interface JobEngineOptions {
  /** Not touched before `connect` / `launchWorker` (the offline OpenAPI export creates an engine too). */
  readonly database: Database;
  /** The same database as `database` (DBOS system tables live in its `dbos` schema, ADR-0016 §1). */
  readonly databaseUrl: string;
  readonly logger: Logger;
  readonly audit: Audit;
  /** Object storage for a Job's temporary files (written by leaf executions, read by J12, ADR-0018). */
  readonly storage: ObjectStorage;
  /** Scopes workflows, queues and schedules in the DBOS tables; api and worker must agree. */
  readonly applicationName?: string;
  /** Fixed per worker so a restarted worker recovers its own workflows (single worker, roadmap 待议). */
  readonly executorId?: string;
  readonly computeThreads?: number;
  /** The coarse re-check of a waiting orchestration (ADR-0015 §2: 30 s). */
  readonly recheckMs?: number;
  /** DBOS queue polling floor of every queue, overriding the queues' own; tests lower it (hot queues poll at 200 ms). */
  readonly queuePollingMs?: number;
  /** false leaves out the DBOS minute schedule (tests that call `runMaintenance` and read its report); default true. */
  readonly minuteSchedule?: boolean;
  /** The engine's time and deadline timers; tests move it forward (ADR-0015 §9). Default: the system clock. */
  readonly clock?: EngineClock;
  /**
   * Size of the pool DBOS owns (ADR-0014 §8). DBOS gets its own pool, not the business one: its queue polls, workflow
   * writes and the background-job lock (killed after 5 s idle-in-transaction) must not wait behind business bursts.
   */
  readonly systemPoolMax?: number;
}

/**
 * Job types, queues and the minute task's scanners handed to the engine before it is frozen; may come in several parts.
 * Scanners come here, not at creation: the host creates the engine before the modules that provide them are built
 * (ADR-0014 §7, ADR-0013 §2).
 */
export interface JobRegistration {
  readonly types: readonly AnyJobType[];
  readonly queues: readonly QueueDeclaration[];
  readonly scanners?: readonly MaintenanceScanner[];
}

export interface JobEngine {
  /** Adds Job types, queues and scanners; only before `freeze`. */
  register(registration: JobRegistration): void;
  /** Checks the whole registry against the assembled error codes (all problems at once) and freezes it; once. */
  freeze(errors: ErrorRegistry): void;
  /** The registered Job types, in registration order. */
  types(): readonly AnyJobType[];
  /**
   * The `validate_only` path (ADR-0008 §4): the same use case as `admit` in the caller's transaction, inside a savepoint
   * that is rolled back (no rows, no enqueue, no audit); the idempotency key is ignored. Throws the same problems.
   */
  validate(tx: Tx, request: SubmitRequest): Promise<void>;
  /** Admission in the caller's transaction; replays a same-key same-params submission. */
  admit(tx: Tx, request: SubmitRequest): Promise<Admitted>;
  /**
   * The definition check of a stored submission (a schedule's `job`, ADR-0017 §2): JOB_TYPE_NOT_FOUND or
   * VALIDATION_FAILED (`/params/...`); returns the type's visibility and kind for the caller's rules. No admission
   * hook runs.
   */
  checkDefinition(type: string, params: unknown): DefinitionCheck;
  /** Commits the cancel, then cancels the workflows; a failing DBOS call is logged and left to reconciliation. */
  cancel(jobId: string): Promise<void>;
  /**
   * The cancel in the caller's transaction (J9, ADR-0015 §6); returns the workflows to hand to `cancelWorkflows` after
   * the transaction committed (never inside it).
   */
  cancelIn(tx: Tx, jobId: string): Promise<readonly string[]>;
  /** Cancels the workflows of committed cancels; a failing DBOS call is logged and left to reconciliation. */
  cancelWorkflows(workflows: readonly string[]): Promise<void>;
  /** Returns the root that got a new attempt. */
  retry(jobId: string, nodeJobId?: string): Promise<string>;
  /** The retry in the caller's transaction (J8); returns the root that got a new attempt. */
  retryIn(tx: Tx, jobId: string, nodeJobId?: string): Promise<string>;
  /**
   * J8 in the caller's transaction (ADR-0009 §4): the batch's trees locked by root in id order, then one retry per Job
   * in its own savepoint; a Job of another game is NOT_FOUND. Outcomes in request order (the root retried).
   */
  retryEach(tx: Tx, jobIds: readonly string[], gameId: string): Promise<ItemOutcome<string>[]>;
  /**
   * J9 in the caller's transaction: locked as `retryEach`, one cancel per Job in its own savepoint. Hand `workflows`
   * (only the items that held) to `cancelWorkflows` after the commit.
   */
  cancelEach(
    tx: Tx,
    jobIds: readonly string[],
    gameId: string,
  ): Promise<{ readonly outcomes: ItemOutcome<undefined>[]; readonly workflows: readonly string[] }>;
  setHandled(jobId: string, handled: boolean): Promise<void>;
  readJob(tx: Tx, jobId: string): Promise<JobView | undefined>;
  /** The Jobs among `jobIds` in brief, with one query (a schedule's runs and their settlement, ADR-0017 §2). */
  jobSummaries(tx: Tx, jobIds: readonly string[]): Promise<JobSummaryView[]>;
  readAttempts(tx: Tx, jobId: string): Promise<AttemptView[]>;
  /** One page of Jobs (J1), read with a fixed number of queries. */
  listJobs(
    tx: Tx,
    filter: JobFilter,
    sort: readonly JobSort[],
    page: { readonly offset: number; readonly limit: number },
  ): Promise<{ items: JobView[]; total: number }>;
  /** The steps of an attempt from DBOS's step records (J11); needs `connect` or `launchWorker`. */
  attemptSteps(attempt: AttemptView): Promise<StepView[]>;
  /** Unfinished Jobs that bound any of these references as inputs (deleting them must be refused). */
  inputHolders(
    tx: Tx,
    refKind: string,
    refIds: readonly string[],
  ): Promise<{ readonly ref_id: string; readonly job_id: string; readonly title: string }[]>;
  /**
   * J12: a temporary file's bytes (ADR-0018 §2). JOB_FILE_NOT_FOUND when the Job has no file of that name,
   * JOB_FILE_EXPIRED once `expires_at` passed (also after its physical deletion).
   * 每次读取都先执行当前注册类型的 authorizeFile；类型不存在时拒绝下载。
   */
  openFile(tx: Tx, jobId: string, name: string): Promise<OpenedFile>;
  /**
   * Deletes expired temporary files and unregistered objects past the time to live (ADR-0018 §4). A use case until M5
   * registers it as a platform system schedule; not part of the minute task.
   */
  purgeExpiredFiles(): Promise<PurgeReport>;
  /**
   * Deletes the finished DBOS records of the minute task older than 30 days (ADR-0014 §7); the system schedule
   * `jobs.purge_ticks` runs it. Needs the DBOS client (`connect` / `launchWorker`).
   */
  purgeTicks(): Promise<{ readonly deleted: number }>;
  /**
   * What the engine holds of a game, counted and removed when it retires (ADR-0043 §8): its Job rows and the DBOS
   * records of their attempts. Bound to the frozen engine; calling it before `freeze` throws.
   */
  readonly gameData: GameData;
  /** The worker heartbeats the minute task writes (`GET /api/system-status`). */
  workerHeartbeats(tx: Tx): Promise<WorkerHeartbeat[]>;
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

/** Per type, the types of its call closure with a root admission hook, by name (ADR-0019 §1). */
function rootAdmitsOf(types: readonly AnyJobType[]): Map<string, AnyJobType[]> {
  const byName = new Map(types.map((t) => [t.type, t]));
  return new Map(
    types.map((type) => {
      const closure = [type.type, ...descendantTypes(type, byName)];
      const hooked = [...new Set(closure)]
        .sort()
        .map((name) => byName.get(name))
        .filter((t): t is AnyJobType => t?.rootAdmit !== undefined);
      return [type.type, hooked];
    }),
  );
}

export function createJobEngine(options: JobEngineOptions): JobEngine {
  const applicationName = options.applicationName ?? "erp4";
  const executorId = options.executorId ?? "erp4-worker";
  const registered: { types: AnyJobType[]; queues: QueueDeclaration[]; scanners: MaintenanceScanner[] } = {
    types: [],
    queues: [],
    scanners: [],
  };
  const clock = options.clock ?? systemClock;
  let core: EngineCore | undefined;
  let client: DBOSClient | undefined;
  let worker: { stop(): Promise<void>; inFlight(): readonly string[] } | undefined;
  let health: HealthSampler | undefined;
  let systemPool: pg.Pool | undefined;
  let stopping = false;

  const frozen = (): EngineCore => {
    if (core === undefined)
      throw new Error("The Job engine is not frozen: register its types and queues, then call freeze()");
    return core;
  };
  const dbosOptions = () => {
    systemPool ??= createSystemPool(options.databaseUrl, options.systemPoolMax ?? SYSTEM_POOL_MAX, options.logger);
    return {
      applicationName,
      databaseUrl: options.databaseUrl,
      pool: systemPool,
      logger: options.logger,
    };
  };
  return {
    register(registration) {
      if (core !== undefined) throw new Error("The Job engine is frozen: types and queues register before freeze()");
      registered.types.push(...registration.types);
      registered.queues.push(...registration.queues);
      registered.scanners.push(...(registration.scanners ?? []));
    },

    freeze(errors) {
      if (core !== undefined) throw new Error("The Job engine is frozen already");
      const { types, queues, scanners } = registered;
      const problems = registryProblems(types, queues, (code) => errors.get(code) !== undefined);
      const scannerNames = scanners.map((s) => s.name);
      for (const name of new Set(scannerNames.filter((n, i) => scannerNames.indexOf(n) !== i)))
        problems.push(`scanner ${name} is registered twice`);
      if (problems.length > 0) throw new JobRegistryError(problems);
      core = {
        database: options.database,
        errors,
        types: new Map(types.map((t) => [t.type, t])),
        queues: new Map(queues.map((q) => [q.name, q])),
        fingerprints: new Map(types.map((t) => [t.type, fingerprintOf(t)])),
        rootAdmits: rootAdmitsOf(types),
        scanners: Object.freeze([...scanners]),
        logger: options.logger,
        audit: options.audit,
        storage: options.storage,
        clock,
        now: () => clock.now(),
        stopping: () => stopping,
        client: () => {
          if (client === undefined)
            throw new Error("The Job engine is not connected: call connect() or launchWorker()");
          return client;
        },
      };
      Object.freeze(types);
      Object.freeze(queues);
    },

    types: () => [...frozen().types.values()],
    validate: (tx, request) => validate(frozen(), tx, request),
    admit: (tx, request) => admit(frozen(), tx, request),
    checkDefinition: (type, params) => checkDefinition(frozen(), type, params),
    cancel: async (jobId) => commands.cancel(frozen(), jobId),
    cancelIn: async (tx, jobId) => commands.cancelIn(frozen(), tx, jobId),
    cancelWorkflows: async (workflows) => commands.cancelCommitted(frozen(), workflows),
    retry: async (jobId, nodeJobId) => commands.retry(frozen(), jobId, nodeJobId),
    retryIn: async (tx, jobId, nodeJobId) => commands.retryIn(frozen(), tx, jobId, nodeJobId),
    retryEach: async (tx, jobIds, gameId) => commands.retryEach(frozen(), tx, jobIds, gameId),
    cancelEach: async (tx, jobIds, gameId) => commands.cancelEach(frozen(), tx, jobIds, gameId),
    setHandled: async (jobId, handled) => commands.setHandled(frozen(), jobId, handled),
    readJob: async (tx, jobId) => readJob(frozen(), tx, jobId),
    jobSummaries: async (tx, jobIds) => {
      frozen();
      return jobSummaries(tx, jobIds);
    },
    readAttempts: async (tx, jobId) => {
      frozen();
      return readAttempts(tx, jobId);
    },
    listJobs: async (tx, filter, sort, page) => listJobs(frozen(), tx, filter, sort, page),
    attemptSteps: async (attempt) => attemptSteps(frozen(), attempt),
    inputHolders: async (tx, refKind, refIds) => inputHolders(frozen(), tx, refKind, refIds),
    openFile: async (tx, jobId, name) => openFile(frozen(), tx, jobId, name),
    purgeExpiredFiles: async () => purgeExpiredFiles(frozen()),
    purgeTicks: async () => {
      const core = frozen();
      return purgeTicks(core.client(), core.now());
    },
    gameData: jobsGameData(frozen),
    workerHeartbeats: async (tx) => {
      frozen();
      return readWorkerHeartbeats(tx);
    },

    async connect() {
      frozen();
      client ??= await createDbosClient(dbosOptions());
    },

    async launchWorker() {
      const engine = frozen();
      if (worker !== undefined) throw new Error("The worker is already launched");
      stopping = false;
      health = startHealthSampler(options.database.pool);
      const signals = await startJobSignals({ databaseUrl: options.databaseUrl, logger: options.logger });
      const compute = createComputePool(options.computeThreads ?? 2);
      const runtime = createRuntime({ core: engine, signals, compute, recheckMs: options.recheckMs ?? 30_000 });
      configureDbos({ ...dbosOptions(), executorId });
      DBOS.registerWorkflow((jobId: string, attempt: number) => runtime.runAttempt(jobId, attempt), {
        name: ATTEMPT_WORKFLOW,
      });
      const tick =
        options.minuteSchedule === false
          ? undefined
          : DBOS.registerWorkflow(
              async (_scheduled: Date, _context: unknown) => {
                // Each part is its own step; a failing scanner is reported after the others ran (ADR-0014 §7 order).
                await DBOS.runStep(() => reconcile(engine), { name: "reconcile" });
                await DBOS.runStep(() => heartbeat(engine, executorId, health), { name: "heartbeat" });
                await DBOS.runStep(() => runScanners(engine, engine.scanners), { name: "scanners" });
              },
              { name: TICK_WORKFLOW },
            );
      try {
        await DBOS.launch();
        // The client first: the schedule's start-up lookback may tick right away, and the tick needs it (ADR-0014 §7).
        client ??= await createDbosClient(dbosOptions());
        for (const queue of engine.queues.values())
          await DBOS.registerQueue(queue.name, {
            ...(queue.globalConcurrency === undefined ? {} : { globalConcurrency: queue.globalConcurrency }),
            ...(queue.workerConcurrency === undefined ? {} : { workerConcurrency: queue.workerConcurrency }),
            ...(queue.partitionConcurrency === undefined ? {} : { partitionConcurrency: queue.partitionConcurrency }),
            ...(queue.rateLimit === undefined ? {} : { rateLimit: queue.rateLimit }),
            // The engine option (tests) overrides every queue; otherwise the queue's own polling floor (hot queues, M7).
            ...(options.queuePollingMs === undefined && queue.minPollingIntervalMs === undefined
              ? {}
              : { minPollingIntervalMs: options.queuePollingMs ?? queue.minPollingIntervalMs }),
            onConflict: "always_update",
          });
        // The only DBOS schedule; no backfill of missed minutes (ADR-0014 §7).
        if (tick !== undefined)
          await DBOS.applySchedules([{ scheduleName: TICK_SCHEDULE, workflowFn: tick, schedule: "* * * * *" }]);
        await heartbeat(engine, executorId, health);
      } catch (error) {
        health?.stop();
        health = undefined;
        await DBOS.shutdown({ deregister: true });
        await signals.close();
        await compute.close();
        throw error;
      }
      worker = {
        inFlight: runtime.inFlight,
        async stop() {
          stopping = true;
          health?.stop();
          health = undefined;
          await DBOS.shutdown({ deregister: true });
          await signals.close();
          await compute.close();
        },
      };
    },

    async runMaintenance() {
      const engine = frozen();
      const report = await reconcile(engine);
      await heartbeat(engine, executorId);
      await runScanners(engine, engine.scanners);
      return report;
    },

    inFlight: () => worker?.inFlight() ?? [],

    async shutdown() {
      await worker?.stop();
      worker = undefined;
      await client?.destroy();
      client = undefined;
      // DBOS does not end a pool it was given.
      await systemPool?.end();
      systemPool = undefined;
    },
  };
}
