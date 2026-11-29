// The engine's operations on existing Jobs (ADR-0015 §4, §6; ADR-0014 §5): cancel, manual retry and the handled mark.
// Each is an engine entry: it opens its own transaction (so it can call DBOS after commit), records the audit in it and
// judges with the same domain functions the `actions` use.
import { AppError, newId, type Tx } from "@erp4/platform";
import { type ActionNode, cancelRefusal, failedChain, handleRefusal, retryRefusal } from "../domain/actions.ts";
import { deadlineOf } from "../domain/deadline.ts";
import { isJobId } from "../domain/ids.ts";
import * as store from "../infrastructure/store.ts";
import { partitionKeyOf } from "./admission.ts";
import { cancelWorkflows, type EngineCore, enqueueAttempt, typeOf } from "./core.ts";

export function actionNode(core: EngineCore, row: store.JobRow): ActionNode {
  return {
    id: row.id,
    parent_job_id: row.parent_job_id,
    state: row.state,
    required: row.required,
    failure: row.failure,
    source: row.source,
    basis_current: core.fingerprints.get(row.type) === row.basis.fingerprint,
  };
}

const jobRef = (core: EngineCore, row: store.JobRow) => ({
  kind: "JOB" as const,
  id: row.id,
  name: core.types.get(row.type)?.title ?? row.type,
});

async function readExisting(tx: Tx, jobId: string): Promise<store.JobRow> {
  const row = isJobId(jobId) ? await store.readJob(tx, jobId) : undefined;
  if (row === undefined) throw new AppError("NOT_FOUND", { detail: `Job ${jobId}` });
  return row;
}

/**
 * Cancels a root and every unfinished descendant in the caller's transaction (ADR-0015 §6) and returns the workflows to
 * cancel once it commits (`cancelWorkflows`); in a batch only the items whose savepoint held hand theirs on.
 */
export async function cancelIn(core: EngineCore, tx: Tx, jobId: string): Promise<readonly string[]> {
  const row = await readExisting(tx, jobId);
  if (row.parent_job_id !== null) throw new AppError("JOB_NOT_CANCELABLE");
  const tree = await store.lockTree(tx, row.id);
  const root = tree[0] as store.JobRow;
  const refusal = cancelRefusal(actionNode(core, root));
  if (refusal !== null) throw new AppError(refusal);
  const now = core.now();
  const ids: string[] = [];
  for (const node of tree) {
    if (node.state !== "QUEUED" && node.state !== "RUNNING") continue;
    const attempt = await store.readAttempt(tx, node.id, node.current_attempt);
    if (attempt === undefined) throw new Error(`Job ${node.id} has no attempt ${node.current_attempt}`);
    if (await store.finishAttempt(tx, node.id, node.current_attempt, { state: "CANCELED", now })) ids.push(attempt.id);
  }
  await core.audit.record(tx, {
    object: jobRef(core, root),
    action: "JOB_CANCEL",
    before: { state: root.state },
    after: { state: "CANCELED" },
  });
  return ids;
}

/**
 * Cancels the workflows of attempts a committed cancel ended. Workflows enqueued through the client have no DBOS parent
 * link, so each is canceled. The cancel is committed already (the copy shows CANCELED and late writes are refused), so
 * a crash before this call or a failing DBOS call does not fail the request: reconciliation cancels workflows still
 * queued or running for ended attempts.
 */
export async function cancelCommitted(core: EngineCore, workflows: readonly string[]): Promise<void> {
  try {
    await cancelWorkflows(core, workflows);
  } catch (error) {
    core.logger.error(
      { event: "jobs.cancel_workflows_failed", workflows, err: error },
      "canceling workflows failed after the cancel committed; reconciliation will cancel them",
    );
  }
}

/** Cancels a root in a transaction of its own, then its workflows (J6). */
export async function cancel(core: EngineCore, jobId: string): Promise<void> {
  const workflows = await core.database.transaction((tx) => cancelIn(core, tx, jobId));
  await cancelCommitted(core, workflows);
}

/**
 * Manual retry (ADR-0015 §4): may name any node of the failed chain and always opens a new attempt of the failed root;
 * the root's orchestration then reuses succeeded children and reopens failed ones. A conditional update on
 * (root, attempt, FAILED) makes a double click open one attempt. Runs in the caller's transaction (J8 batches it).
 */
export async function retryIn(core: EngineCore, tx: Tx, jobId: string, nodeJobId?: string): Promise<string> {
  const row = await readExisting(tx, jobId);
  const tree = await store.lockTree(tx, row.root_job_id);
  const nodes = tree.map((n) => actionNode(core, n));
  const targetId = nodeJobId ?? jobId;
  const target = nodes.find((n) => n.id === targetId);
  if (target === undefined || (nodeJobId !== undefined && !failedChain(nodes).some((n) => n.id === nodeJobId)))
    throw new AppError("JOB_NODE_NOT_IN_CHAIN");
  const refusal = retryRefusal(target, nodes);
  if (refusal !== null) throw new AppError(refusal);
  const root = tree[0] as store.JobRow;
  const type = typeOf(core, root.type);
  const now = core.now();
  const next = {
    id: newId(),
    job_id: root.id,
    attempt: root.current_attempt + 1,
    parent_attempt: null,
    deadline: deadlineOf(now, type.timeout_ms, null),
    created_at: now,
  };
  if (!(await store.reopen(tx, root.id, { attempt: root.current_attempt, states: ["FAILED"] }, next)))
    throw new AppError("JOB_NOT_RETRYABLE");
  await enqueueAttempt(
    core,
    tx,
    { id: next.id, jobId: root.id, number: next.attempt },
    type,
    partitionKeyOf(core, type, root.params),
  );
  await core.audit.record(tx, {
    object: jobRef(core, root),
    action: "JOB_RETRY",
    before: { attempt: root.current_attempt, state: root.state },
    after: { attempt: next.attempt, state: "QUEUED" },
  });
  return root.id;
}

/** Manual retry in a transaction of its own (J5). */
export async function retry(core: EngineCore, jobId: string, nodeJobId?: string): Promise<string> {
  return core.database.transaction((tx) => retryIn(core, tx, jobId, nodeJobId));
}

/** Marks or unmarks a failed root as handled (ADR-0014 §5). */
export async function setHandled(core: EngineCore, jobId: string, handled: boolean): Promise<void> {
  await core.database.transaction(async (tx) => {
    const [row] = isJobId(jobId) ? await store.lockJobs(tx, [jobId]) : [];
    if (row === undefined) throw new AppError("NOT_FOUND", { detail: `Job ${jobId}` });
    const refusal = handleRefusal(actionNode(core, row));
    if (refusal !== null) throw new AppError(refusal);
    await store.setHandled(tx, jobId, handled);
    await core.audit.record(tx, {
      object: jobRef(core, row),
      action: "JOB_SET_HANDLED",
      before: { handled: row.handled },
      after: { handled },
    });
  });
}
