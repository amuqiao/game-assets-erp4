// Admission (ADR-0014 §3): validate, then in the caller's transaction — idempotency, frozen basis with the code
// fingerprint, the Job, its first attempt, its neutral inputs and the DBOS enqueue — so the Job runs only if the
// business transaction commits. Business checks (`items.lockAlive`, object state...) are the calling use case's, in the
// same transaction, before `admit`.
import {
  AppError,
  fieldErrorsFromZod,
  newId,
  type ObjectKind,
  type RequestSource,
  savepoint,
  type Tx,
} from "@erp4/platform";
import type { AnyJobType, InputRef } from "../contract/define.ts";
import { isPartitionedQueue } from "../contract/define.ts";
import { paramsHash } from "../domain/canonical.ts";
import { deadlineOf } from "../domain/deadline.ts";
import * as store from "../infrastructure/store.ts";
import { type EngineCore, enqueueAttempt } from "./core.ts";

export interface SubmitRequest {
  /** Null for platform-level Jobs. */
  readonly game_id: string | null;
  readonly type: string;
  readonly params: unknown;
  readonly idempotency_key?: string;
  /** 1–9, default 5 (ADR-0040 J3). */
  readonly priority?: number;
  readonly source: RequestSource;
  readonly source_ref?: { readonly kind: ObjectKind; readonly id: string };
  readonly request_id: string;
  /** Object actions name their object (ADR-0010). */
  readonly target?: { readonly kind: ObjectKind; readonly id: string; readonly action: string };
  readonly inputs?: readonly InputRef[];
  /** The caller's part of the frozen basis (selected preference, rules snapshot...); the engine adds the fingerprint. */
  readonly basis?: Readonly<Record<string, unknown>>;
}

/** A request that passed validation: the parsed parameters and what admission derives from them. */
export interface Prepared {
  readonly type: AnyJobType;
  readonly params: unknown;
  readonly hash: string;
  readonly partitionKey: string | null;
}

export interface Admitted {
  readonly job: store.JobRow;
  /** Same key, type and parameters as an existing Job: that Job, nothing written (ADR-0009 §3). */
  readonly replayed: boolean;
}

/** Clients may only submit public types; children and system sources may submit internal ones. */
const CLIENT_SOURCES: readonly RequestSource[] = ["WORKBENCH", "CLI"];

/** The partition key of `params` on a partitioned queue; null elsewhere. A missing key is a wiring bug. */
export function partitionKeyOf(core: EngineCore, type: AnyJobType, params: unknown): string | null {
  const queue = core.queues.get(type.queue);
  if (queue === undefined || !isPartitionedQueue(queue)) return null;
  const key = type.partitionKey?.(params);
  if (key === undefined || key === "")
    throw new Error(`Job type ${type.type} computed no partition key for partitioned queue ${queue.name}`);
  return key;
}

/** Validation only (the `validate_only` path and the start of `admit`): no writes, no enqueue. */
export function prepare(
  core: EngineCore,
  request: Pick<SubmitRequest, "type" | "params" | "source">,
  as: "root" | "child",
): Prepared {
  const type = core.types.get(request.type);
  if (type === undefined) throw new AppError("JOB_TYPE_NOT_FOUND", { detail: request.type });
  if (as === "root" && type.visibility === "INTERNAL" && CLIENT_SOURCES.includes(request.source))
    throw new AppError("JOB_TYPE_NOT_SUBMITTABLE", { detail: request.type });
  const parsed = type.params.safeParse(request.params);
  if (!parsed.success)
    throw new AppError("VALIDATION_FAILED", {
      errors: fieldErrorsFromZod(parsed.error.issues, request.params, ["params"]),
    });
  return {
    type,
    params: parsed.data,
    hash: paramsHash(type.type, parsed.data),
    partitionKey: partitionKeyOf(core, type, parsed.data),
  };
}

function replayOrConflict(existing: store.JobRow, prepared: Prepared): Admitted {
  if (existing.type === prepared.type.type && existing.params_hash === prepared.hash)
    return { job: existing, replayed: true };
  throw new AppError("IDEMPOTENCY_KEY_CONFLICT", { detail: `key used by Job ${existing.id}` });
}

const isIdempotencyViolation = (error: unknown) =>
  typeof error === "object" &&
  error !== null &&
  (error as { code?: unknown }).code === "23505" &&
  (error as { constraint?: unknown }).constraint === "jobs_idempotency_key";

/** Drizzle may wrap the pg error; look at it and at its cause. */
const violatesIdempotency = (error: unknown) =>
  isIdempotencyViolation(error) || (error instanceof Error && isIdempotencyViolation(error.cause));

export async function admit(core: EngineCore, tx: Tx, request: SubmitRequest): Promise<Admitted> {
  const prepared = prepare(core, request, "root");
  const key = request.idempotency_key;
  if (key !== undefined) {
    const existing = await store.findByIdempotencyKey(tx, request.game_id, key);
    if (existing !== undefined) return replayOrConflict(existing, prepared);
  }
  const now = core.now();
  const jobId = newId();
  const attemptId = newId();
  const job: store.NewJob = {
    id: jobId,
    game_id: request.game_id,
    type: prepared.type.type,
    state: "QUEUED",
    parent_job_id: null,
    root_job_id: jobId,
    call_key: null,
    required: true,
    idempotency_key: key ?? null,
    params: prepared.params,
    params_hash: prepared.hash,
    basis: { ...request.basis, fingerprint: core.fingerprints.get(prepared.type.type) as string },
    target_kind: request.target?.kind ?? null,
    target_id: request.target?.id ?? null,
    target_action: request.target?.action ?? null,
    priority: request.priority ?? 5,
    source: request.source,
    source_ref_kind: request.source_ref?.kind ?? null,
    source_ref_id: request.source_ref?.id ?? null,
    request_id: request.request_id,
    current_attempt: 1,
    created_at: now,
  };
  try {
    // A concurrent admission with the same key waits on the unique index, then fails here: answer with its Job.
    await savepoint(tx, () => store.insertJob(tx, job));
  } catch (error) {
    if (key === undefined || !violatesIdempotency(error)) throw error;
    const existing = await store.findByIdempotencyKey(tx, request.game_id, key);
    if (existing === undefined) throw error;
    return replayOrConflict(existing, prepared);
  }
  await store.insertAttempt(tx, {
    id: attemptId,
    job_id: jobId,
    attempt: 1,
    parent_attempt: null,
    deadline: deadlineOf(now, prepared.type.timeout_ms, null),
    created_at: now,
  });
  await store.insertInputs(tx, jobId, request.inputs ?? []);
  await enqueueAttempt(core, tx, { id: attemptId, jobId, number: 1 }, prepared.type, prepared.partitionKey);
  if (request.source !== "JOB")
    await core.audit.record(tx, {
      object: { kind: "JOB", id: jobId, name: prepared.type.title },
      action: "JOB_SUBMIT",
      after: { type: prepared.type.type, params: prepared.params },
    });
  const written = await store.readJob(tx, jobId);
  if (written === undefined) throw new Error(`Job ${jobId} vanished inside its own transaction`);
  return { job: written, replayed: false };
}
