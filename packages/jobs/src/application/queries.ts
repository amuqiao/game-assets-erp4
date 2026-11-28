// Reading a Job as the engine presents it (ADR-0040 §2.2): the copy, its neutral inputs and outputs, the cost rolled up
// from attempts (ADR-0019 §5) and `actions` from the same domain judgment the commands use. The HTTP schema and the
// `ItemSummary` of the first output are the routes' (M2).
import type { ActionState, ErrorRegistry, ObjectKind, Tx } from "@erp4/platform";
import type { Cost, InputRef, OutputRef } from "../contract/define.ts";
import type { JobState } from "../contract/enums.ts";
import { type ActionVerdict, jobActions } from "../domain/actions.ts";
import { type CostAttempt, jobCost } from "../domain/cost.ts";
import type { FailureRecord } from "../domain/failure.ts";
import * as store from "../infrastructure/store.ts";
import { actionNode } from "./commands.ts";
import type { EngineCore } from "./core.ts";

export interface JobView {
  readonly id: string;
  readonly game_id: string | null;
  readonly type: string;
  readonly state: JobState;
  readonly source: string;
  readonly source_ref: { readonly kind: ObjectKind; readonly id: string } | null;
  readonly parent_job_id: string | null;
  readonly root_job_id: string;
  readonly call_key: string | null;
  readonly child_count: number;
  readonly target: { readonly kind: ObjectKind; readonly id: string; readonly action: string } | null;
  readonly params: unknown;
  readonly basis: store.Basis;
  readonly inputs: readonly InputRef[];
  readonly outputs: { readonly count: number; readonly first: OutputRef | null };
  readonly result: unknown;
  readonly failure: FailureRecord | null;
  readonly attempt: number;
  readonly progress: store.Progress | null;
  readonly cost: Cost | null;
  readonly priority: number;
  readonly idempotency_key: string | null;
  readonly handled: boolean;
  readonly created_at: Date;
  readonly started_at: Date | null;
  readonly finished_at: Date | null;
  readonly actions: {
    readonly retry: ActionState;
    readonly cancel: ActionState;
    readonly set_handled: ActionState;
    readonly rerun: ActionState;
  };
}

export interface AttemptView {
  readonly id: string;
  readonly attempt: number;
  readonly state: JobState;
  readonly parent_attempt: number | null;
  readonly auto_retries: number;
  readonly deadline: Date | null;
  readonly failure: FailureRecord | null;
  /** Its own spending plus that of the child attempts it opened. */
  readonly cost: Cost | null;
  readonly started_at: Date | null;
  readonly finished_at: Date | null;
}

/** An action verdict with the registry's title as the reason (ADR-0010). */
function actionState(errors: ErrorRegistry, verdict: ActionVerdict): ActionState {
  if (verdict.allowed || verdict.reason_code === undefined) return { allowed: true };
  return {
    allowed: false,
    reason_code: verdict.reason_code,
    reason: errors.get(verdict.reason_code)?.title ?? verdict.reason_code,
  };
}

const costAttempts = (rows: Awaited<ReturnType<typeof store.readTreeAttempts>>): CostAttempt[] =>
  rows.map((a) => ({
    job_id: a.job_id,
    attempt: a.attempt,
    parent_job_id: a.parent_job_id,
    parent_attempt: a.parent_attempt,
    cost: a.cost,
  }));

export async function readJob(core: EngineCore, tx: Tx, jobId: string): Promise<JobView | undefined> {
  const row = await store.readJob(tx, jobId);
  if (row === undefined) return undefined;
  const tree = await store.readTree(tx, row.root_job_id);
  const attempts = await store.readTreeAttempts(tx, row.root_job_id);
  const type = core.types.get(row.type);
  const actions = jobActions({
    node: actionNode(core, row),
    tree: tree.map((n) => actionNode(core, n)),
    type: type === undefined ? null : { visibility: type.visibility, kind: type.kind },
  });
  return {
    id: row.id,
    game_id: row.game_id,
    type: row.type,
    state: row.state,
    source: row.source,
    source_ref:
      row.source_ref_kind === null || row.source_ref_id === null
        ? null
        : { kind: row.source_ref_kind as ObjectKind, id: row.source_ref_id },
    parent_job_id: row.parent_job_id,
    root_job_id: row.root_job_id,
    call_key: row.call_key,
    child_count: tree.filter((n) => n.parent_job_id === row.id).length,
    target:
      row.target_kind === null || row.target_id === null || row.target_action === null
        ? null
        : { kind: row.target_kind as ObjectKind, id: row.target_id, action: row.target_action },
    params: row.params,
    basis: row.basis,
    inputs: await store.readInputs(tx, row.id),
    outputs: await store.countOutputs(tx, row.id),
    result: row.result,
    failure: row.failure,
    attempt: row.current_attempt,
    progress: row.progress,
    cost: jobCost(row.id, costAttempts(attempts)),
    priority: row.priority,
    idempotency_key: row.idempotency_key,
    handled: row.handled,
    created_at: row.created_at,
    started_at: row.started_at,
    finished_at: row.finished_at,
    actions: {
      retry: actionState(core.errors, actions.retry),
      cancel: actionState(core.errors, actions.cancel),
      set_handled: actionState(core.errors, actions.set_handled),
      rerun: actionState(core.errors, actions.rerun),
    },
  };
}

export async function readAttempts(tx: Tx, jobId: string): Promise<AttemptView[]> {
  const row = await store.readJob(tx, jobId);
  if (row === undefined) return [];
  const all = costAttempts(await store.readTreeAttempts(tx, row.root_job_id));
  const own = await store.readAttempts(tx, jobId);
  return own.map((a) => ({
    id: a.id,
    attempt: a.attempt,
    state: a.state,
    parent_attempt: a.parent_attempt,
    auto_retries: a.auto_retries,
    deadline: a.deadline,
    failure: a.failure,
    cost: jobCost(
      jobId,
      all.filter((c) => c.job_id !== jobId || c.attempt === a.attempt),
    ),
    started_at: a.started_at,
    finished_at: a.finished_at,
  }));
}

/** A worker's heartbeat row, written by the minute task (ADR-0014 §7). */
export interface WorkerHeartbeat {
  readonly executor_id: string;
  readonly started_at: Date;
  readonly heartbeat_at: Date;
}

export async function readWorkerHeartbeats(tx: Tx): Promise<WorkerHeartbeat[]> {
  return store.readWorkers(tx);
}
