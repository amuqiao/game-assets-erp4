// Child Jobs (ADR-0015 §1–§2, §4): submitting under a call key in tree-order locks, and waiting for children in one
// step woken by NOTIFY, a coarse re-check or the cancel signal.
import { AppError, newId, savepoint, type Tx } from "@erp4/platform";
import type { AdmitDecision, AnyJobType, ChildOutcome, InputRef } from "../contract/define.ts";
import { isTerminal } from "../contract/enums.ts";
import { childOutcome } from "../domain/child-outcome.ts";
import type { StoredError } from "../domain/failure.ts";
import { fingerprintOf } from "../domain/fingerprint.ts";
import { freezeFlow } from "../domain/flow.ts";
import { dbosPriority } from "../domain/priority.ts";
import type { JobSignals } from "../infrastructure/signals.ts";
import * as store from "../infrastructure/store.ts";
import { prepare, uniqueInputs } from "./admission.ts";
import { type EngineCore, enqueueAttempt } from "./core.ts";

/** The attempt of an orchestration, as its children see it. */
export interface ParentAttempt {
  readonly job_id: string;
  readonly attempt: number;
  readonly type: string;
  readonly deadline_ms: number | null;
  /** The parent attempt's start order: it orders its children in the queues (ADR-0015 §3). */
  readonly run_seq: number | null;
}

export type SubmitResult =
  | { readonly kind: "submitted" }
  | { readonly kind: "closed" }
  | { readonly kind: "refused"; readonly error: StoredError };

export interface ChildRequest {
  readonly callKey: string;
  readonly type: string;
  readonly params: unknown;
  readonly required: boolean;
  readonly inputs: readonly InputRef[];
}

/** A refusal of the child's admission hook: the parent fails with its code (ADR-0014 §3). */
class HookRefused extends Error {
  readonly error: StoredError;
  constructor(error: StoredError) {
    super(`admission hook refused: ${error.code}`);
    this.error = error;
  }
}

/** The basis a parent hands down: everything but its own fingerprint and flow. */
function inheritedBasis(parent: store.JobRow): Record<string, unknown> {
  const { fingerprint: _own, flow: _flow, ...rest } = parent.basis;
  return rest;
}

/** Runs the child type's admission hook in a savepoint; an AppError it throws becomes a refusal. */
async function runHook(
  tx: Tx,
  type: AnyJobType,
  parent: store.JobRow,
  params: unknown,
  callKey: string,
): Promise<AdmitDecision> {
  const hook = type.admit;
  if (hook === undefined) return {};
  try {
    return await savepoint(tx, () =>
      hook(tx, {
        game_id: parent.game_id,
        type: type.type,
        params,
        parent: { job_id: parent.id, basis: inheritedBasis(parent) },
      }),
    );
  } catch (error) {
    if (error instanceof AppError)
      throw new HookRefused({
        code: error.code,
        detail: error.detail === undefined ? callKey : `${callKey}: ${error.detail}`,
      });
    throw error;
  }
}

/**
 * One transaction: lock the path, find or create the child (its type's admission hook runs before any row is written,
 * and again when a failed child is reopened), reopen it on a new parent attempt, enqueue.
 */
export async function submitChild(
  core: EngineCore,
  parent: ParentAttempt,
  request: ChildRequest,
): Promise<SubmitResult> {
  const parentType = core.types.get(parent.type);
  if (parentType?.execution !== "ORCHESTRATED" || !parentType.childTypes.includes(request.type))
    return {
      kind: "refused",
      error: { code: "INTERNAL_ERROR", detail: `${request.type} is not a child type of ${parent.type}` },
    };
  let prepared: ReturnType<typeof prepare>;
  try {
    prepared = prepare(core, { type: request.type, params: request.params, source: "JOB" }, "child");
  } catch (error) {
    if (error instanceof AppError) return { kind: "refused", error: { code: error.code, detail: request.callKey } };
    throw error;
  }
  const childType = prepared.type;
  try {
    return await submitIn(core, parent, request, prepared, childType);
  } catch (error) {
    if (error instanceof HookRefused) return { kind: "refused", error: error.error };
    throw error;
  }
}

async function submitIn(
  core: EngineCore,
  parent: ParentAttempt,
  request: ChildRequest,
  prepared: ReturnType<typeof prepare>,
  childType: AnyJobType,
): Promise<SubmitResult> {
  return core.database.transaction(async (tx): Promise<SubmitResult> => {
    const path = await store.lockPath(tx, parent.job_id);
    const self = path.at(-1) as store.JobRow;
    if (
      self.current_attempt !== parent.attempt ||
      self.state !== "RUNNING" ||
      path.slice(0, -1).some((node) => isTerminal(node.state))
    )
      return { kind: "closed" };
    const now = core.now();
    // The parent's deadline bounds the child's, which only starts counting when the child starts running (ADR-0015 §6).
    const cap = parent.deadline_ms === null ? null : new Date(parent.deadline_ms);
    const priority = dbosPriority(self.priority, parent.run_seq);
    const existing = await store.findChild(tx, parent.job_id, request.callKey);
    if (existing === undefined) {
      const decision = await runHook(tx, childType, self, prepared.params, request.callKey);
      await createChild(core, tx, self, request, prepared, decision, cap, priority, now);
      return { kind: "submitted" };
    }
    // Reuse needs the same submission: an orchestration whose parameters drift is not deterministic.
    if (existing.type !== request.type || existing.params_hash !== prepared.hash)
      return { kind: "refused", error: { code: "JOB_CHILD_MISMATCH", detail: request.callKey } };
    if (existing.state === "SUCCEEDED" || !isTerminal(existing.state)) return { kind: "submitted" };
    const ended = await store.readAttempt(tx, existing.id, existing.current_attempt);
    if (ended === undefined) throw new Error(`Job ${existing.id} has no attempt ${existing.current_attempt}`);
    // Ended within this very parent attempt: a replay of the submission, not a reason to run it again.
    if (ended.parent_attempt === parent.attempt) return { kind: "submitted" };
    if (existing.state === "FAILED" && existing.failure?.retryable === false) return { kind: "submitted" };
    // Reopened: checked and locked again (its inputs may have gone since it ended); the basis stays as frozen.
    const decision = await runHook(tx, childType, self, prepared.params, request.callKey);
    await store.insertInputs(tx, existing.id, uniqueInputs([...request.inputs, ...(decision.inputs ?? [])]));
    const next = {
      id: newId(),
      job_id: existing.id,
      attempt: existing.current_attempt + 1,
      parent_attempt: parent.attempt,
      deadline_cap: cap,
      created_at: now,
    };
    if (
      !(await store.reopen(
        tx,
        existing.id,
        { attempt: existing.current_attempt, states: ["FAILED", "CANCELED"] },
        next,
      ))
    )
      throw new Error(`Child ${existing.id} changed while its parent's path was locked`);
    await enqueueAttempt(
      core,
      tx,
      { id: next.id, jobId: existing.id, number: next.attempt },
      childType,
      prepared.partitionKey,
      priority,
    );
    return { kind: "submitted" };
  });
}

async function createChild(
  core: EngineCore,
  tx: Tx,
  parent: store.JobRow,
  request: ChildRequest,
  prepared: ReturnType<typeof prepare>,
  decision: AdmitDecision,
  cap: Date | null,
  priority: number,
  now: Date,
): Promise<void> {
  const jobId = newId();
  const attemptId = newId();
  await store.insertJob(tx, {
    id: jobId,
    game_id: parent.game_id,
    type: prepared.type.type,
    state: "QUEUED",
    parent_job_id: parent.id,
    root_job_id: parent.root_job_id,
    call_key: request.callKey,
    required: request.required,
    idempotency_key: null,
    params: prepared.params,
    params_hash: prepared.hash,
    // A child inherits its parent's frozen basis, which wins over its own hook's; fingerprint and flow belong to its own type
    // (ADR-0015 §1).
    basis: freezeFlow(prepared.type, {
      ...decision.basis,
      ...inheritedBasis(parent),
      fingerprint: core.fingerprints.get(prepared.type.type) ?? fingerprintOf(prepared.type),
    }),
    target_kind: null,
    target_id: null,
    target_action: null,
    priority: parent.priority,
    source: "JOB",
    source_ref_kind: null,
    source_ref_id: null,
    request_id: parent.request_id,
    current_attempt: 1,
    created_at: now,
  });
  await store.insertAttempt(tx, {
    id: attemptId,
    job_id: jobId,
    attempt: 1,
    parent_attempt: parent.current_attempt,
    deadline_cap: cap,
    created_at: now,
  });
  await store.insertInputs(tx, jobId, uniqueInputs([...request.inputs, ...(decision.inputs ?? [])]));
  await enqueueAttempt(core, tx, { id: attemptId, jobId, number: 1 }, prepared.type, prepared.partitionKey, priority);
}

/**
 * What one wait ended with (serialisable: it is the step's checkpoint). A failed required child ends the parent with
 * `JOB_CHILD_FAILED`, as retryable as the child (a canceled child can run again).
 */
export type WaitResult =
  | { readonly kind: "done"; readonly children: Readonly<Record<string, ChildOutcome>> }
  | { readonly kind: "required_failed"; readonly call_key: string; readonly retryable: boolean }
  | { readonly kind: "closed" }
  | { readonly kind: "timeout" };

/** One read of the database: null while children still run and the tree above is open. */
async function check(
  tx: Tx,
  parent: ParentAttempt,
  children: ReadonlyMap<string, string>,
  now: Date,
): Promise<WaitResult | null> {
  const path = await store.readPath(tx, parent.job_id);
  const self = path.at(-1) as store.JobRow;
  if (
    self.current_attempt !== parent.attempt ||
    self.state !== "RUNNING" ||
    path.slice(0, -1).some((n) => isTerminal(n.state))
  )
    return { kind: "closed" };
  if (parent.deadline_ms !== null && now.getTime() >= parent.deadline_ms) return { kind: "timeout" };
  const outcomes: Record<string, ChildOutcome> = {};
  let running = false;
  for (const [callKey, childId] of children) {
    const row = await store.readJob(tx, childId);
    if (row === undefined) throw new Error(`Child ${childId} vanished`);
    if (!isTerminal(row.state)) {
      running = true;
      continue;
    }
    const outcome = childOutcome({ id: row.id, state: row.state, result: row.result, failure: row.failure });
    if (row.required && outcome.state !== "SUCCEEDED")
      return {
        kind: "required_failed",
        call_key: callKey,
        // A failed child has its record (childOutcome checked); a canceled one has none and can run again.
        retryable: row.failure?.retryable ?? true,
      };
    outcomes[callKey] = outcome;
  }
  return running ? null : { kind: "done", children: outcomes };
}

/**
 * Waits for children (ADR-0015 §2): register the watch first (children, the parent and its ancestors), then read;
 * when nothing decided, wait for a notification, the re-check timer, the deadline or `signal` (cancel), and read again.
 */
export async function awaitChildren(
  core: EngineCore,
  signals: JobSignals,
  recheckMs: number,
  parent: ParentAttempt,
  callKeys: readonly string[],
  signal: AbortSignal,
): Promise<WaitResult> {
  const { children, pathIds } = await core.database.transaction(async (tx) => {
    const found = new Map<string, string>();
    for (const callKey of callKeys) {
      const child = await store.findChild(tx, parent.job_id, callKey);
      if (child === undefined) throw new Error(`awaitChildren: no child was submitted under call key ${callKey}`);
      found.set(callKey, child.id);
    }
    return { children: found, pathIds: (await store.readPath(tx, parent.job_id)).map((n) => n.id) };
  });
  const watch = signals.watch([...children.values(), ...pathIds]);
  // The wait races the parent's deadline on the engine's clock (ADR-0015 §9): the timer ends the wait the moment the
  // clock reaches it, whether that is real time passing or a test moving the clock forward.
  const deadline = new AbortController();
  const timer = parent.deadline_ms === null ? undefined : core.clock.timer(parent.deadline_ms, () => deadline.abort());
  const wake = AbortSignal.any([signal, deadline.signal]);
  try {
    for (;;) {
      const seen = watch.generation();
      const now = core.now();
      const result = await core.database.transaction((tx) => check(tx, parent, children, now));
      if (result !== null) return result;
      try {
        await watch.changed(seen, recheckMs, wake);
      } catch (error) {
        // The deadline timer fired (not a cancel): the wait ends as a timeout, as `check` would judge it.
        if (deadline.signal.aborted && !signal.aborted) return { kind: "timeout" };
        throw error;
      }
    }
  } finally {
    timer?.cancel();
    watch.dispose();
  }
}
