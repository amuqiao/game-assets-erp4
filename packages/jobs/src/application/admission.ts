// Admission (ADR-0014 §3) in the caller's transaction: a known idempotency key replays (before any business check),
// then the object-action entry check, the parameters, the caller's precheck, the type's admission hook (business checks and locks of the module that registered the type,
// returning its part of the basis and the inputs), the Job, its first attempt, its neutral inputs and the DBOS enqueue
// — so the Job runs only if the transaction commits. `validate_only` runs the same use case in a rolled-back savepoint.
import {
  AppError,
  fieldErrorsFromZod,
  newId,
  type ObjectKind,
  type RequestSource,
  savepoint,
  type Tx,
} from "@erp4/platform";
import type { AnyJobType, CallerPrecheck, InputRef } from "../contract/define.ts";
import { isPartitionedQueue } from "../contract/define.ts";
import { paramsHash } from "../domain/canonical.ts";
import { freezeFlow } from "../domain/flow.ts";
import { dbosPriority } from "../domain/priority.ts";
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
  /**
   * Set by object-action endpoints (`:allocate`, `:export`) only: an `OBJECT_ACTION` type is admitted only with it, so
   * `POST /jobs` refuses one with JOB_TYPE_NOT_SUBMITTABLE whatever the request source (ADR-0014 §2, ADR-0010 §2).
   */
  readonly via_object_action?: true;
  /** The caller's precondition check, run after the replay and before the admission hook (ADR-0014 §3). */
  readonly precheck?: CallerPrecheck;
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

/** The registered type a request names, refused when a client may not submit it. */
function typeFor(core: EngineCore, request: Pick<SubmitRequest, "type" | "source">, as: "root" | "child"): AnyJobType {
  const type = core.types.get(request.type);
  if (type === undefined) throw new AppError("JOB_TYPE_NOT_FOUND", { detail: request.type });
  if (as === "root" && type.visibility === "INTERNAL" && CLIENT_SOURCES.includes(request.source))
    throw new AppError("JOB_TYPE_NOT_SUBMITTABLE", { detail: request.type });
  return type;
}

/** Parameter validation (zod) of a request; no reads, no writes. */
export function prepare(
  core: EngineCore,
  request: Pick<SubmitRequest, "type" | "params" | "source">,
  as: "root" | "child",
): Prepared {
  const type = typeFor(core, request, as);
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

/** What a definition check found: the type's visibility and kind, for the caller's own rules. */
export interface DefinitionCheck {
  readonly visibility: AnyJobType["visibility"];
  readonly kind: AnyJobType["kind"];
}

/**
 * The definition check of a stored submission (ADR-0017 §2, a schedule's `job`): the type exists and its parameters
 * parse (VALIDATION_FAILED, pointers under `/params`). No hook, no read, no write: business checks run at each
 * submission. Visibility is reported, not judged (who may submit what is the caller's rule).
 */
export function checkDefinition(core: EngineCore, type: string, params: unknown): DefinitionCheck {
  const prepared = prepare(core, { type, params, source: "SCHEDULE" }, "root");
  return { visibility: prepared.type.visibility, kind: prepared.type.kind };
}

/**
 * Same key as an existing Job (ADR-0009 §3): the same type and parameters replay it, anything else is a conflict. It
 * runs before any business check (ADR-0014 §3), so a replay answers even when the inputs are gone by now; parameters
 * that no longer parse cannot be the accepted ones.
 */
function replayOrConflict(core: EngineCore, existing: store.JobRow, request: SubmitRequest): Admitted {
  const type = core.types.get(request.type);
  const parsed = type?.params.safeParse(request.params);
  if (
    existing.type === request.type &&
    parsed?.success === true &&
    existing.params_hash === paramsHash(request.type, parsed.data)
  )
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

/** Inputs without duplicates (same role and reference), first occurrence first. */
export function uniqueInputs(inputs: readonly InputRef[]): InputRef[] {
  const seen = new Set<string>();
  return inputs.filter((input) => {
    const key = `${input.role}\u0000${input.ref_kind}\u0000${input.ref_id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Thrown inside a validation savepoint to roll it back; carries nothing out. */
class ValidationRollback extends Error {
  constructor() {
    super("validate_only rolls back");
    this.name = "ValidationRollback";
  }
}

/**
 * The `validate_only` path (ADR-0008 §4, ADR-0014 §3): the same use case as `admit` in a savepoint that is always
 * rolled back, so the problems are the same ones. The idempotency key is ignored and nothing is enqueued.
 */
export async function validate(core: EngineCore, tx: Tx, request: SubmitRequest): Promise<void> {
  const { idempotency_key: _ignored, ...rest } = request;
  try {
    await savepoint(tx, async () => {
      await admitIn(core, tx, rest, false);
      throw new ValidationRollback();
    });
  } catch (error) {
    if (!(error instanceof ValidationRollback)) throw error;
  }
}

export async function admit(core: EngineCore, tx: Tx, request: SubmitRequest): Promise<Admitted> {
  return admitIn(core, tx, request, true);
}

/**
 * Admission in the caller's transaction: type, replay of a known key, parameters, the type's admission hook, then the
 * rows and the enqueue (skipped when validating, whose savepoint is rolled back anyway).
 */
async function admitIn(core: EngineCore, tx: Tx, request: SubmitRequest, enqueue: boolean): Promise<Admitted> {
  const type = typeFor(core, request, "root");
  if (request.via_object_action === true && (type.kind !== "OBJECT_ACTION" || request.target === undefined))
    throw new Error(`Only an object-action type with a target is submitted through an object action (${type.type})`);
  // A known key replays first: the same key through POST /jobs may answer an existing object-action Job (ADR-0014 §3).
  const key = request.idempotency_key;
  if (key !== undefined) {
    const existing = await store.findByIdempotencyKey(tx, request.game_id, key);
    if (existing !== undefined) return replayOrConflict(core, existing, request);
  }
  // An object-action type is admitted only through its object's action endpoint (ADR-0014 §2, ADR-0010 §2).
  if (type.kind === "OBJECT_ACTION" && request.via_object_action !== true)
    throw new AppError("JOB_TYPE_NOT_SUBMITTABLE", { detail: `${type.type} 只能经对象动作提交` });
  const prepared = prepare(core, request, "root");
  // The caller's preconditions (`If-Match`, the object's state): after the replay, before the type's hook.
  await request.precheck?.(tx);
  // Root admission hooks of the call closure (ADR-0019 §1): checked here, frozen into the root's basis.
  let closureBasis: Readonly<Record<string, unknown>> = {};
  for (const reached of core.rootAdmits.get(prepared.type.type) ?? []) {
    const hooked = await reached.rootAdmit?.(tx, { game_id: request.game_id, type: prepared.type.type });
    closureBasis = { ...closureBasis, ...hooked?.basis };
  }
  const decision = (await prepared.type.admit?.(tx, {
    game_id: request.game_id,
    type: prepared.type.type,
    params: prepared.params,
    parent: null,
  })) ?? { basis: {}, inputs: [] };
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
    basis: freezeFlow(prepared.type, {
      ...request.basis,
      ...closureBasis,
      ...decision.basis,
      fingerprint: core.fingerprints.get(prepared.type.type) as string,
    }),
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
    return replayOrConflict(core, existing, request);
  }
  await store.insertAttempt(tx, {
    id: attemptId,
    job_id: jobId,
    attempt: 1,
    parent_attempt: null,
    deadline_cap: null,
    created_at: now,
  });
  await store.insertInputs(tx, jobId, uniqueInputs([...(request.inputs ?? []), ...(decision.inputs ?? [])]));
  if (enqueue)
    await enqueueAttempt(
      core,
      tx,
      { id: attemptId, jobId, number: 1 },
      prepared.type,
      prepared.partitionKey,
      dbosPriority(job.priority, null),
    );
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
