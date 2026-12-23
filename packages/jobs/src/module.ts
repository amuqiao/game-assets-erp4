// The platform module `jobs` (ADR-0012 §1, ADR-0013 §2): registers the engine's error codes, its settings and the four
// platform queues (orchestration, default leaf, CPU, CPU orchestration) through the same assembly as business modules.
// The engine itself is created by the host before assembly (`createJobEngine`, the `jobs` service modules receive) and frozen with the assembled Job types and queues,
// because module Job types only exist after phase 2. The temporary-file cleanup (`jobs.purge_files`, ADR-0018 §4,
// ADR-0017 §3) is declared here as the module's hourly platform system schedule; its type wraps the engine's use case,
// so the host adds it where it binds the module to the engine (`purgeFilesJob`).
import {
  defineModule,
  integerFromText,
  type ModuleSchedule,
  type ObjectKind,
  type ReferenceChecker,
} from "@erp4/platform";
import { z } from "zod";
import { COMPUTE_ORCHESTRATION_QUEUE_NAME, COMPUTE_QUEUE_NAME, defineJob, defineQueue } from "./contract/define.ts";
import type { RefKind } from "./contract/enums.ts";
import { JOBS_ERRORS } from "./contract/errors.ts";
import type { JobEngine } from "./engine.ts";

/**
 * DBOS 队列轮询的下限（ADR-0014 §8，M7）：热点队列 200 ms（DBOS 默认 1000 ms，一次三跳的出关要多等约 1.5 s），其余
 * 队列保持 DBOS 默认。引擎启动参数，不是用户设置。
 */
export const HOT_QUEUE_POLLING_MS = 200;

/** Orchestration waits hold their slot, so this queue has no global or partition limit (ADR-0015 §3). */
export const ORCHESTRATION_QUEUE = defineQueue({
  name: "jobs.orchestration",
  workerConcurrency: 64,
  minPollingIntervalMs: HOT_QUEUE_POLLING_MS,
});
/** Leaf work without its own resource limits. */
export const DEFAULT_QUEUE = defineQueue({
  name: "jobs.default",
  workerConcurrency: 8,
  minPollingIntervalMs: HOT_QUEUE_POLLING_MS,
});

/**
 * CPU 队列（ADR-0015 §3、§8，agent 裁决，B2）：`workerConcurrency` 取线程池线程数 `compute_threads`——与 api、worker
 * 建线程池用的是同一个设置项，所以同时在跑的 CPU 叶子不多于线程，排队等线程不计入截止。只设 `workerConcurrency`，
 * 和其他叶子队列一样参与死锁检查。
 */
export function computeQueue(threads: number) {
  return defineQueue({
    name: COMPUTE_QUEUE_NAME,
    workerConcurrency: threads,
    minPollingIntervalMs: HOT_QUEUE_POLLING_MS,
  });
}

/**
 * 重计算编排的队列（ADR-0015 §3，M7）：只收编排，并发 `compute_threads × 2`。编排一开跑就占名额并计时，若几十个
 * 编排同时开跑而子 Job 在 CPU 队列排长队，编排会在运行中超时；超出的编排改在根排队阶段等（排队不计时）。
 * 死锁检查照常：它的后代在 `jobs.compute`，不是同一个队列。
 */
export function computeOrchestrationQueue(threads: number) {
  return defineQueue({
    name: COMPUTE_ORCHESTRATION_QUEUE_NAME,
    workerConcurrency: threads * 2,
    minPollingIntervalMs: HOT_QUEUE_POLLING_MS,
  });
}

export const JobsSettings = z.strictObject({
  /** Threads of the `ctx.compute` pool (`ERP4_JOBS_COMPUTE_THREADS`); CPU queues keep workerConcurrency ≤ this. */
  compute_threads: z.preprocess(integerFromText, z.int().min(1).max(64)).default(2),
});

export const PURGE_FILES_JOB_TYPE = "jobs.purge_files";

/** Hourly, platform-wide (ADR-0017 §3; agent 裁决，M5). */
export const PURGE_FILES_SCHEDULE: ModuleSchedule = {
  key: "purge_files",
  name: "清理 Job 临时文件",
  scope: "PLATFORM",
  cron: "0 * * * *",
  job: { type: PURGE_FILES_JOB_TYPE, params: {} },
};

export const PURGE_TICKS_JOB_TYPE = "jobs.purge_ticks";

/** Daily, platform-wide (ADR-0014 §7). */
export const PURGE_TICKS_SCHEDULE: ModuleSchedule = {
  key: "purge_ticks",
  name: "清理引擎心跳记录",
  scope: "PLATFORM",
  cron: "50 3 * * *",
  job: { type: PURGE_TICKS_JOB_TYPE, params: {} },
};

export const jobsModule = defineModule({
  name: "jobs",
  depends: [],
  settings: JobsSettings,
  errors: JOBS_ERRORS,
  build: (ctx) => ({
    queues: [
      ORCHESTRATION_QUEUE,
      DEFAULT_QUEUE,
      computeQueue(ctx.settings.compute_threads),
      computeOrchestrationQueue(ctx.settings.compute_threads),
    ],
    schedules: [PURGE_FILES_SCHEDULE, PURGE_TICKS_SCHEDULE],
  }),
});

/**
 * The maintenance type of the temporary-file cleanup (INTERNAL: only system schedules submit it, ADR-0017 §3): one leaf
 * running the engine's `purgeExpiredFiles`, safe to run again. The engine is frozen before anything executes.
 */
export function purgeFilesJob(engine: Pick<JobEngine, "purgeExpiredFiles">) {
  return defineJob({
    type: PURGE_FILES_JOB_TYPE,
    title: "清理 Job 临时文件",
    description: "删除过期的导出文件与未登记的孤儿对象",
    visibility: "INTERNAL",
    kind: "PLAIN",
    execution: "LEAF",
    params: z.strictObject({}),
    result: z.strictObject({ deleted_files: z.int().min(0), deleted_orphans: z.int().min(0) }),
    errors: [],
    queue: DEFAULT_QUEUE.name,
    execute: async () => {
      const report = await engine.purgeExpiredFiles();
      return { deleted_files: report.files, deleted_orphans: report.orphans };
    },
  });
}

/** The maintenance type of the heartbeat-record cleanup (INTERNAL: only its system schedule submits it, ADR-0014 §7). */
export function purgeTicksJob(engine: Pick<JobEngine, "purgeTicks">) {
  return defineJob({
    type: PURGE_TICKS_JOB_TYPE,
    title: "清理引擎心跳记录",
    description: "删除已结束且超过 30 天的引擎心跳工作流记录",
    visibility: "INTERNAL",
    kind: "PLAIN",
    execution: "LEAF",
    params: z.strictObject({}),
    result: z.strictObject({ deleted: z.int().min(0) }),
    errors: [],
    queue: DEFAULT_QUEUE.name,
    execute: () => engine.purgeTicks(),
  });
}

/**
 * The reference checker of objects unfinished Jobs consume (ADR-0014 §3, ADR-0025 §1): a referenced object bound as an
 * input of a queued or running Job (a batch root binds every planned input) is held by that Job and cannot be deleted.
 * `kind` is both the reference kind in `job_inputs` and the object kind deletions check.
 */
export function jobInputHolders(engine: Pick<JobEngine, "inputHolders">, kind: RefKind & ObjectKind): ReferenceChecker {
  return {
    kind,
    async check(tx, ids) {
      const holders = await engine.inputHolders(tx, kind, ids);
      return holders.map((h) => ({ id: h.ref_id, holder: { kind: "JOB", id: h.job_id, name: h.title } }));
    },
  };
}
