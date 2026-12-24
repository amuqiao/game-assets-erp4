// Reading Jobs as the engine presents them (ADR-0040 §2.2): the copy, its neutral inputs and outputs, the cost rolled up
// from attempts (ADR-0019 §5) and `actions` from the same domain judgment the commands use; a page is read with a fixed
// number of queries whatever its size.
import type { ActionState, ErrorRegistry, ObjectKind, Tx } from "@erp4/platform";
import type { Cost, InputRef, OutputRef } from "../contract/define.ts";
import type { JobState, StepState } from "../contract/enums.ts";
import { type ActionVerdict, jobActions } from "../domain/actions.ts";
import { type CostAttempt, jobCost } from "../domain/cost.ts";
import type { FailureRecord } from "../domain/failure.ts";
import { isJobId } from "../domain/ids.ts";
import * as store from "../infrastructure/store.ts";
import { actionNode } from "./commands.ts";
import type { EngineCore } from "./core.ts";
import { type RecordedOperation, recordedOperation, systemStepTitle } from "./execution-topology.ts";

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

/** Views of these rows with O(1) queries for the whole set (ADR-0010 §3): trees, attempts, inputs, outputs. */
export async function jobViews(core: EngineCore, tx: Tx, rows: readonly store.JobRow[]): Promise<JobView[]> {
  if (rows.length === 0) return [];
  const rootIds = [...new Set(rows.map((r) => r.root_job_id))];
  const ids = rows.map((r) => r.id);
  const trees = await store.readTrees(tx, rootIds);
  const allAttempts = costAttempts(await store.readTreesAttempts(tx, rootIds));
  const inputs = await store.readInputsOf(tx, ids);
  const outputs = await store.readOutputsOf(tx, ids);
  const treeOf = new Map<string, store.JobRow[]>();
  for (const node of trees) treeOf.set(node.root_job_id, [...(treeOf.get(node.root_job_id) ?? []), node]);
  return rows.map((row) => {
    const tree = treeOf.get(row.root_job_id) ?? [row];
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
      inputs: inputs.get(row.id) ?? [],
      outputs: outputs.get(row.id) ?? { count: 0, first: null },
      result: row.result,
      failure: row.failure,
      attempt: row.current_attempt,
      progress: row.progress,
      cost: jobCost(
        row.id,
        allAttempts.filter((a) => tree.some((n) => n.id === a.job_id)),
      ),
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
  });
}

export async function readJob(core: EngineCore, tx: Tx, jobId: string): Promise<JobView | undefined> {
  if (!isJobId(jobId)) return undefined;
  const row = await store.readJob(tx, jobId);
  if (row === undefined) return undefined;
  const [view] = await jobViews(core, tx, [row]);
  return view;
}

/** A Job in brief (ADR-0040 §1.3 `JobSummary`): what a schedule's runs embed. */
export interface JobSummaryView {
  readonly id: string;
  readonly type: string;
  readonly state: JobState;
  readonly created_at: Date;
  readonly finished_at: Date | null;
  readonly failure: { readonly code: string; readonly title: string } | null;
}

/** The Jobs among `ids` in brief, read with one query; unknown or malformed ids are left out. */
export async function jobSummaries(tx: Tx, ids: readonly string[]): Promise<JobSummaryView[]> {
  const rows = await store.readJobs(tx, [...new Set(ids.filter(isJobId))]);
  return rows.map((row) => ({
    id: row.id,
    type: row.type,
    state: row.state,
    created_at: row.created_at,
    finished_at: row.finished_at,
    failure: row.failure === null ? null : { code: row.failure.code, title: row.failure.title },
  }));
}

/** One page of Jobs as views (J1). */
export async function listJobs(
  core: EngineCore,
  tx: Tx,
  filter: store.JobFilter,
  sort: readonly store.JobSort[],
  page: { readonly offset: number; readonly limit: number },
): Promise<{ items: JobView[]; total: number }> {
  const { rows, total } = await store.listJobs(tx, filter, sort, page);
  return { items: await jobViews(core, tx, rows), total };
}

/** Unfinished Jobs holding these references as inputs (the reference checker of objects a running Job consumes). */
export async function inputHolders(
  core: EngineCore,
  tx: Tx,
  refKind: string,
  refIds: readonly string[],
): Promise<{ readonly ref_id: string; readonly job_id: string; readonly title: string }[]> {
  const rows = await store.inputHolders(tx, refKind, refIds);
  const seen = new Set<string>();
  return rows
    .filter((r) => {
      const key = `${r.ref_id}/${r.job_id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((r) => ({ ref_id: r.ref_id, job_id: r.job_id, title: core.types.get(r.type)?.title ?? r.type }));
}

export async function readAttempts(tx: Tx, jobId: string): Promise<AttemptView[]> {
  if (!isJobId(jobId)) return [];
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

/** One step of an attempt as the timeline shows it (J11), read from DBOS's step records. */
export interface StepView {
  readonly name: string;
  readonly system_title?: string;
  readonly operation?: RecordedOperation;
  readonly state: StepState;
  readonly started_at: Date;
  readonly finished_at: Date | null;
  readonly error: { readonly code: string; readonly detail?: string } | null;
}

/** What a recorded step value says about failing: the engine's steps return failures as values, not errors. */
function failureInOutput(output: unknown): { code: string; detail?: string } | null {
  if (typeof output !== "object" || output === null) return null;
  const value = output as { kind?: unknown; error?: { code?: unknown; detail?: unknown } };
  if (value.kind === "timeout") return { code: "JOB_TIMEOUT" };
  if (value.kind === "required_failed") return { code: "JOB_CHILD_FAILED" };
  if (
    (value.kind === "err" || value.kind === "error" || value.kind === "refused") &&
    typeof value.error?.code === "string"
  )
    return typeof value.error.detail === "string"
      ? { code: value.error.code, detail: value.error.detail }
      : { code: value.error.code };
  return null;
}

/** The steps of one attempt (its workflow id is the attempt id), in execution order. */
export async function attemptSteps(core: EngineCore, attempt: AttemptView): Promise<StepView[]> {
  const steps = (await core.client().listWorkflowSteps(attempt.id)) ?? [];
  return steps.flatMap((step): StepView[] => {
    if (step.startedAtEpochMs === undefined) return [];
    const finished = step.completedAtEpochMs === undefined ? null : new Date(step.completedAtEpochMs);
    const failure =
      step.error !== null ? { code: "INTERNAL_ERROR", detail: step.error.message } : failureInOutput(step.output);
    const state: StepState =
      finished === null
        ? attempt.state === "CANCELED"
          ? "CANCELED"
          : "RUNNING"
        : failure !== null
          ? "FAILED"
          : "SUCCEEDED";
    const systemTitle = systemStepTitle(step.name);
    const operation = recordedOperation(step.name, step.output);
    return [
      {
        name: step.name,
        ...(operation === undefined ? {} : { operation }),
        ...(systemTitle === undefined ? {} : { system_title: systemTitle }),
        state,
        started_at: new Date(step.startedAtEpochMs),
        finished_at: finished,
        error: failure,
      },
    ];
  });
}
