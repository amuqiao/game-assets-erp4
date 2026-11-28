// A Job's `actions` (ADR-0010, ADR-0040 §2.2): the same judgment the commands make, so a button and its operation never
// disagree. Pure: the caller reads the facts (root, failed chain, current fingerprints) and passes them in.
import type { JobKind, JobState, JobVisibility } from "../contract/enums.ts";
import { isTerminal } from "../contract/enums.ts";
import type { FailureRecord } from "./failure.ts";

export interface ActionVerdict {
  readonly allowed: boolean;
  readonly reason_code?: string;
}

export interface JobActions {
  readonly retry: ActionVerdict;
  readonly cancel: ActionVerdict;
  readonly set_handled: ActionVerdict;
  readonly rerun: ActionVerdict;
}

/** The facts about one node the actions need. */
export interface ActionNode {
  readonly id: string;
  readonly parent_job_id: string | null;
  readonly state: JobState;
  readonly required: boolean;
  readonly failure: FailureRecord | null;
  readonly source: string;
  /** Whether its frozen fingerprint still matches the code. */
  readonly basis_current: boolean;
}

export interface ActionFacts {
  readonly node: ActionNode;
  /** Every node of its tree (root included), in any order. */
  readonly tree: readonly ActionNode[];
  /** The registered type of the node, or null when the type no longer exists. */
  readonly type: { readonly visibility: JobVisibility; readonly kind: JobKind } | null;
}

const ALLOWED: ActionVerdict = { allowed: true };
const refused = (reason_code: string): ActionVerdict => ({ allowed: false, reason_code });

/**
 * The failed chain under a failed root: the root and every FAILED required descendant whose parent is in the chain.
 * Empty when the root did not fail.
 */
export function failedChain(tree: readonly ActionNode[]): ActionNode[] {
  const root = tree.find((n) => n.parent_job_id === null);
  if (root === undefined || root.state !== "FAILED") return [];
  const chain = [root];
  const inChain = new Set([root.id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const node of tree)
      if (
        !inChain.has(node.id) &&
        node.parent_job_id !== null &&
        inChain.has(node.parent_job_id) &&
        node.state === "FAILED" &&
        node.required
      ) {
        chain.push(node);
        inChain.add(node.id);
        grew = true;
      }
  }
  return chain;
}

/** Why manual retry of `node` is refused, or null when allowed (it always lands on the failed root, ADR-0015 §4). */
export function retryRefusal(node: ActionNode, tree: readonly ActionNode[]): string | null {
  if (node.state !== "FAILED") return "JOB_NOT_RETRYABLE";
  const root = tree.find((n) => n.parent_job_id === null);
  if (root === undefined) throw new Error(`Tree of Job ${node.id} has no root`);
  const chain = failedChain(tree);
  // An optional child that failed under a parent that succeeded: rerunning it changes nothing.
  if (!chain.some((n) => n.id === node.id)) return "JOB_NOT_RETRYABLE";
  if (root.source === "SCHEDULE") return "JOB_RETRY_SCHEDULED";
  if (chain.some((n) => !n.basis_current)) return "JOB_RETRY_BASIS_CHANGED";
  if (chain.some((n) => n.failure?.retryable === false)) return "JOB_NOT_RETRYABLE";
  return null;
}

export function cancelRefusal(node: ActionNode): string | null {
  if (node.parent_job_id !== null) return "JOB_NOT_CANCELABLE";
  if (isTerminal(node.state)) return "JOB_ALREADY_FINISHED";
  return null;
}

export function handleRefusal(node: ActionNode): string | null {
  return node.parent_job_id === null && node.state === "FAILED" ? null : "JOB_NOT_HANDLEABLE";
}

export function rerunRefusal(type: ActionFacts["type"]): string | null {
  if (type === null || type.visibility !== "PUBLIC" || type.kind === "OBJECT_ACTION") return "JOB_TYPE_NOT_SUBMITTABLE";
  return null;
}

const verdict = (refusal: string | null): ActionVerdict => (refusal === null ? ALLOWED : refused(refusal));

export function jobActions(facts: ActionFacts): JobActions {
  return {
    retry: verdict(retryRefusal(facts.node, facts.tree)),
    cancel: verdict(cancelRefusal(facts.node)),
    set_handled: verdict(handleRefusal(facts.node)),
    rerun: verdict(rerunRefusal(facts.type)),
  };
}
