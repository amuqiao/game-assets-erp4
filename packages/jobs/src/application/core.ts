// What every part of the engine shares: the frozen registry, the database, the DBOS client and the clock.
import type { Audit, Database, ErrorRegistry, Logger, ObjectStorage, Tx } from "@erp4/platform";
import { PLATFORM_ERRORS } from "@erp4/platform";
import { connOf } from "@erp4/platform/connection";
import type { AnyJobType, MaintenanceScanner, QueueDeclaration } from "../contract/define.ts";
import { isPartitionedQueue } from "../contract/define.ts";
import { JOBS_ERRORS } from "../contract/errors.ts";
import type { EngineClock } from "../infrastructure/clock.ts";
import { APPLICATION_VERSION, ATTEMPT_WORKFLOW, type DBOSClient } from "../infrastructure/dbos.ts";

export interface EngineCore {
  readonly database: Database;
  readonly errors: ErrorRegistry;
  readonly types: ReadonlyMap<string, AnyJobType>;
  readonly queues: ReadonlyMap<string, QueueDeclaration>;
  /** The current code fingerprint of each type. */
  readonly fingerprints: ReadonlyMap<string, string>;
  /**
   * For each type, the types of its call closure (itself and its descendants) that declare a root admission hook,
   * by name (ADR-0019 §1).
   */
  readonly rootAdmits: ReadonlyMap<string, readonly AnyJobType[]>;
  /** The minute task's scanners, registered with the types (ADR-0014 §7). */
  readonly scanners: readonly MaintenanceScanner[];
  readonly logger: Logger;
  readonly audit: Audit;
  /** Where leaf executions write a Job's temporary files (`exports/<job_id>/<name>`, ADR-0018 §1). */
  readonly storage: ObjectStorage;
  /** The engine's time: `now` and the timers of deadlines (ADR-0015 §9). */
  readonly clock: EngineClock;
  readonly now: () => Date;
  /**
   * True once the worker began shutting down (ADR-0015 §8): errors caused by the abort or the terminated threads are
   * neither classified nor recorded as failures; DBOS recovers the workflows on the next start.
   */
  stopping(): boolean;
  /** The DBOS client; throws before `connect` / `launchWorker`. */
  client(): DBOSClient;
}

const ENGINE_CODES = [...PLATFORM_ERRORS, ...JOBS_ERRORS].map((e) => e.code);

/** Codes an execution of `type` may fail with; anything else is recorded as INTERNAL_ERROR. */
export function allowedCodes(type: AnyJobType): ReadonlySet<string> {
  return new Set([...ENGINE_CODES, ...type.errors]);
}

export function typeOf(core: EngineCore, name: string): AnyJobType {
  const type = core.types.get(name);
  if (type === undefined) throw new Error(`Job type ${name} is not registered`);
  return type;
}

/** Enqueues attempt `attemptId` of a Job in the caller's transaction (ADR-0014 §3): it runs only if the commit does. */
export async function enqueueAttempt(
  core: EngineCore,
  tx: Tx,
  attempt: { readonly id: string; readonly jobId: string; readonly number: number },
  type: AnyJobType,
  partitionKey: string | null,
  /** The DBOS priority (`dbosPriority`, ADR-0015 §3). */
  priority: number,
): Promise<void> {
  const queue = core.queues.get(type.queue);
  if (queue === undefined) throw new Error(`Queue ${type.queue} of ${type.type} is not declared`);
  // DBOS leaves a workflow on a partitioned queue without a key ENQUEUED forever, silently (ADR-0015 M1 conclusion).
  if (isPartitionedQueue(queue) && (partitionKey === null || partitionKey === ""))
    throw new Error(`Job type ${type.type} is on partitioned queue ${queue.name} but has no partition key`);
  await core.client().enqueueInTransaction(
    connOf(tx).client,
    {
      queueName: queue.name,
      workflowName: ATTEMPT_WORKFLOW,
      workflowID: attempt.id,
      appVersion: APPLICATION_VERSION,
      priority,
      ...(partitionKey === null ? {} : { queuePartitionKey: partitionKey }),
    },
    attempt.jobId,
    attempt.number,
  );
}

/** Cancels DBOS workflows after the transaction that marked their attempts CANCELED committed (ADR-0015 §6). */
export async function cancelWorkflows(core: EngineCore, workflowIds: readonly string[]): Promise<void> {
  if (workflowIds.length > 0) await core.client().cancelWorkflows([...workflowIds]);
}
