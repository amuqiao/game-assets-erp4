import { expect, test, vi } from "vitest";
import type { EngineCore } from "../../src/application/core.ts";
import { executionTopology } from "../../src/application/execution-topology.ts";
import { type AttemptView, attemptSteps } from "../../src/application/queries.ts";

const attempt: AttemptView = {
  id: "attempt-2",
  attempt: 2,
  state: "FAILED",
  parent_attempt: null,
  auto_retries: 0,
  deadline: null,
  failure: null,
  cost: null,
  started_at: null,
  finished_at: null,
};
const result = (name: string, output: unknown) => ({
  name,
  output,
  error: null,
  startedAtEpochMs: 100,
  completedAtEpochMs: 200,
});
const coreOf = (rows: readonly object[]) => {
  const read = vi.fn(async () => rows);
  return { read, core: { client: () => ({ listWorkflowSteps: read }) } as unknown as EngineCore };
};

test("attempt queries bind children only from the selected attempt's persisted DBOS results", async () => {
  const { read, core } = coreOf([
    result("draw", { kind: "ok", value: "not part of the contract" }),
    result("submit:a,b", { kind: "submitted" }),
    result("await:a,b", { kind: "done", children: { "a,b": { state: "SUCCEEDED" } } }),
    result("store", undefined),
    { name: "reserved-not-started", output: null, error: null },
  ]);
  const steps = await attemptSteps(core, attempt);
  expect(read).toHaveBeenCalledWith(attempt.id);
  expect(steps).toHaveLength(4);
  expect(steps[1]).toMatchObject({ system_title: "提交子 Job a,b", operation: { kind: "SUBMIT", call_key: "a,b" } });
  expect(executionTopology(steps)).toEqual({
    nodes: [
      { id: "step:0", step_index: 0 },
      { id: "child:1", call_key: "a,b" },
      { id: "step:3", step_index: 3 },
    ],
    edges: [
      { source: "step:0", target: "child:1" },
      { source: "child:1", target: "step:3" },
    ],
  });
});

test("persisted refusal and required-child failure cannot become successful child references", async () => {
  const { core } = coreOf([
    result("submit:image", { kind: "refused", error: { code: "JOB_CHILD_MISMATCH", detail: "image" } }),
    result("await:image", { kind: "required_failed", call_key: "image" }),
  ]);
  const steps = await attemptSteps(core, attempt);
  expect(steps.map((step) => [step.state, step.error?.code, step.operation])).toEqual([
    ["FAILED", "JOB_CHILD_MISMATCH", undefined],
    ["FAILED", "JOB_CHILD_FAILED", undefined],
  ]);
  expect(executionTopology(steps).nodes).toEqual([
    { id: "step:0", step_index: 0 },
    { id: "step:1", step_index: 1 },
  ]);
});

test("an interrupted wait stays visible and cancellation comes from its actual attempt", async () => {
  const { core } = coreOf([{ ...result("await:image", undefined), completedAtEpochMs: undefined }]);
  const steps = await attemptSteps(core, { ...attempt, state: "CANCELED" });
  expect(steps[0]).toMatchObject({ state: "CANCELED", system_title: "等待子 Job", finished_at: null });
  expect(executionTopology(steps)).toEqual({ nodes: [{ id: "step:0", step_index: 0 }], edges: [] });
});
