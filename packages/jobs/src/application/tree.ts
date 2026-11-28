// Tree operations every writer shares (ADR-0015 §1, §6): the late-write guard and closing a subtree, both under locks
// taken in tree order.
import type { Tx } from "@erp4/platform";
import { isTerminal } from "../contract/enums.ts";
import type { FailureRecord } from "../domain/failure.ts";
import * as store from "../infrastructure/store.ts";

export type Liveness = "alive" | "closed";

/**
 * Locks the path root → … → `jobId` and tells whether `attempt` may still write: it is the Job's current attempt, it
 * runs, and no ancestor ended. An attempt whose ancestor ended is closed here (CANCELED) in the same transaction: a
 * child submitted while its tree was being canceled is not in the cancel's snapshot, so it closes itself.
 */
export async function guardAttempt(tx: Tx, jobId: string, attempt: number, now: Date): Promise<Liveness> {
  const path = await store.lockPath(tx, jobId);
  const self = path.at(-1);
  if (self === undefined || self.id !== jobId) throw new Error(`Job ${jobId} does not exist`);
  if (self.current_attempt !== attempt || self.state !== "RUNNING") return "closed";
  if (path.slice(0, -1).some((node) => isTerminal(node.state))) {
    await store.finishAttempt(tx, jobId, attempt, { state: "CANCELED", now });
    return "closed";
  }
  return "alive";
}

/**
 * Cancels the unfinished descendants of `jobId` (whose path the caller already locked: descendants come later in tree
 * order) and returns their workflow ids, to cancel in DBOS after commit.
 */
export async function cancelDescendants(tx: Tx, self: store.JobRow, now: Date): Promise<string[]> {
  const tree = await store.readTree(tx, self.root_job_id);
  const below = new Set([self.id]);
  const descendants = tree.filter((node) => {
    if (node.parent_job_id === null || !below.has(node.parent_job_id)) return false;
    below.add(node.id);
    return true;
  });
  const workflows: string[] = [];
  const unfinished = descendants.filter((node) => !isTerminal(node.state)).map((node) => node.id);
  for (const node of await store.lockJobs(tx, unfinished)) {
    if (isTerminal(node.state)) continue;
    const attempt = await store.readAttempt(tx, node.id, node.current_attempt);
    if (attempt === undefined) throw new Error(`Job ${node.id} has no attempt ${node.current_attempt}`);
    if (await store.finishAttempt(tx, node.id, node.current_attempt, { state: "CANCELED", now }))
      workflows.push(attempt.id);
  }
  return workflows;
}

export interface Closed {
  readonly closed: boolean;
  readonly workflows: readonly string[];
}

/**
 * Ends `attempt` of `jobId` with `outcome` and cancels its unfinished descendants (failure, timeout, a closed tree,
 * reconciliation). Nothing happens when the attempt already ended.
 */
export async function closeSubtree(tx: Tx, jobId: string, attempt: number, outcome: store.Finish): Promise<Closed> {
  const path = await store.lockPath(tx, jobId);
  const self = path.at(-1);
  if (self === undefined || self.id !== jobId) throw new Error(`Job ${jobId} does not exist`);
  if (self.current_attempt !== attempt || isTerminal(self.state)) return { closed: false, workflows: [] };
  const workflows = await cancelDescendants(tx, self, outcome.now);
  const closed = await store.finishAttempt(tx, jobId, attempt, outcome);
  return { closed, workflows };
}

/**
 * The failure transaction of `attempt`: ends it FAILED and closes its subtree; `unknownCostOf` (the attempt id) marks
 * the attempt's spending PENDING when the failure is COST_UNKNOWN — after the path is locked, like every writer (tree
 * first, then attempt rows), and even when someone else ended the attempt first: the spending is unknown either way.
 */
export async function failSubtree(
  tx: Tx,
  jobId: string,
  attempt: number,
  failure: FailureRecord,
  now: Date,
  unknownCostOf: string | null,
): Promise<Closed> {
  const closed = await closeSubtree(tx, jobId, attempt, { state: "FAILED", now, failure });
  if (unknownCostOf !== null) await store.markCostPending(tx, unknownCostOf);
  return closed;
}
