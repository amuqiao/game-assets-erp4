import { describe, expect, test } from "vitest";
import { type ActionNode, failedChain, jobActions } from "../../src/domain/actions.ts";

const failure = (retryable: boolean) => ({ code: "X", title: "x", hint: null, retryable });
const node = (over: Partial<ActionNode> & Pick<ActionNode, "id">): ActionNode => ({
  parent_job_id: null,
  state: "FAILED",
  required: true,
  failure: failure(true),
  source: "WORKBENCH",
  basis_current: true,
  ...over,
});
const publicType = { visibility: "PUBLIC", kind: "PRODUCTION" } as const;

describe("Job actions", () => {
  const root = node({ id: "r" });
  const required = node({ id: "c1", parent_job_id: "r" });
  const optional = node({ id: "c2", parent_job_id: "r", required: false });
  const tree = [root, required, optional, node({ id: "g", parent_job_id: "c1" })];

  test("the failed chain follows failed required children from a failed root", () => {
    expect(failedChain(tree).map((n) => n.id)).toEqual(["r", "c1", "g"]);
    expect(failedChain([node({ id: "r", state: "SUCCEEDED" })])).toEqual([]);
  });

  test("a failed root: retry, set handled and rerun allowed; cancel refused as finished", () => {
    expect(jobActions({ node: root, tree, type: publicType })).toEqual({
      retry: { allowed: true },
      cancel: { allowed: false, reason_code: "JOB_ALREADY_FINISHED" },
      set_handled: { allowed: true },
      rerun: { allowed: true },
    });
  });

  test("a child in the chain may be retried (it lands on the root) but never canceled or marked", () => {
    expect(jobActions({ node: required, tree, type: publicType })).toMatchObject({
      retry: { allowed: true },
      cancel: { allowed: false, reason_code: "JOB_NOT_CANCELABLE" },
      set_handled: { allowed: false, reason_code: "JOB_NOT_HANDLEABLE" },
    });
  });

  test("retry refusals: not failed, optional child under a succeeded parent, scheduled, changed code, non-retryable chain", () => {
    const retryOf = (n: ActionNode, t: ActionNode[]) => jobActions({ node: n, tree: t, type: publicType }).retry;
    expect(retryOf(node({ id: "r", state: "RUNNING" }), [node({ id: "r", state: "RUNNING" })])).toMatchObject({
      reason_code: "JOB_NOT_RETRYABLE",
    });
    const okRoot = node({ id: "r", state: "SUCCEEDED", failure: null });
    expect(retryOf(optional, [okRoot, optional])).toMatchObject({ reason_code: "JOB_NOT_RETRYABLE" });
    const scheduled = node({ id: "r", source: "SCHEDULE" });
    expect(retryOf(scheduled, [scheduled])).toMatchObject({ reason_code: "JOB_RETRY_SCHEDULED" });
    const changed = node({ id: "c1", parent_job_id: "r", basis_current: false });
    expect(retryOf(root, [root, changed])).toMatchObject({ reason_code: "JOB_RETRY_BASIS_CHANGED" });
    const fatal = node({ id: "c1", parent_job_id: "r", failure: failure(false) });
    expect(retryOf(root, [root, fatal])).toMatchObject({ reason_code: "JOB_NOT_RETRYABLE" });
  });

  test("rerun needs a public, non object-action type that still exists", () => {
    expect(jobActions({ node: root, tree: [root], type: null }).rerun).toMatchObject({
      reason_code: "JOB_TYPE_NOT_SUBMITTABLE",
    });
    expect(
      jobActions({ node: root, tree: [root], type: { visibility: "INTERNAL", kind: "PLAIN" } }).rerun.allowed,
    ).toBe(false);
    expect(
      jobActions({ node: root, tree: [root], type: { visibility: "PUBLIC", kind: "OBJECT_ACTION" } }).rerun.allowed,
    ).toBe(false);
  });

  test("a running root may be canceled", () => {
    const running = node({ id: "r", state: "RUNNING", failure: null });
    expect(jobActions({ node: running, tree: [running], type: publicType }).cancel).toEqual({ allowed: true });
  });
});
