import { describe, expect, test } from "vitest";
import { executionTopology, recordedOperation, systemStepTitle } from "../../src/application/execution-topology.ts";
import type { StepState } from "../../src/contract/enums.ts";
import { JobExecutionTopology } from "../../src/interface/schemas.ts";

const checkpoint = (name: string, state: StepState = "SUCCEEDED") => ({ name, state });
const recorded = (name: string, output: unknown, state: StepState = "SUCCEEDED") => {
  const operation = recordedOperation(name, output);
  return { ...checkpoint(name, state), ...(operation ? { operation } : {}) };
};
const submit = (key: string) => recorded(`submit:${key}`, { kind: "submitted" });
const wait = (...keys: string[]) =>
  recorded(`await:${keys.join(",")}`, { kind: "done", children: Object.fromEntries(keys.map((key) => [key, {}])) });
const edge = (source: string, target: string) => ({ source, target });

test("an attempt with no execution records has no inferred nodes", () => {
  expect(executionTopology([])).toEqual({ nodes: [], edges: [] });
  expect(executionTopology([checkpoint("start"), checkpoint("succeed")])).toEqual({ nodes: [], edges: [] });
});

test("checkpoints retain their own occurrence and recorded order", () => {
  expect(executionTopology([checkpoint("draw"), checkpoint("restore"), checkpoint("restore")])).toEqual({
    nodes: [
      { id: "step:0", step_index: 0 },
      { id: "step:1", step_index: 1 },
      { id: "step:2", step_index: 2 },
    ],
    edges: [edge("step:0", "step:1"), edge("step:1", "step:2")],
  });
});

test("submitted children share their predecessor and a successful wait joins the next checkpoint", () => {
  const topology = executionTopology([
    checkpoint("draw"),
    submit("sprite"),
    submit("backdrop"),
    wait("sprite", "backdrop"),
    checkpoint("compose"),
  ]);
  expect(topology).toEqual({
    nodes: [
      { id: "step:0", step_index: 0 },
      { id: "child:1", call_key: "sprite" },
      { id: "child:2", call_key: "backdrop" },
      { id: "step:4", step_index: 4 },
    ],
    edges: [edge("step:0", "child:1"), edge("step:0", "child:2"), edge("child:1", "step:4"), edge("child:2", "step:4")],
  });
  expect(JobExecutionTopology.parse(topology)).toEqual(topology);
});

test("a checkpoint may proceed while a submitted child is still pending", () => {
  const topology = executionTopology([
    checkpoint("prepare"),
    submit("image"),
    checkpoint("prepare-metadata"),
    wait("image"),
    checkpoint("store"),
  ]);
  expect(topology.edges).toEqual([
    edge("step:0", "child:1"),
    edge("step:0", "step:2"),
    edge("step:2", "step:4"),
    edge("child:1", "step:4"),
  ]);
});

test("a failed or unfinished wait retains its step without inventing a completed join", () => {
  for (const state of ["RUNNING", "FAILED", "CANCELED"] as const) {
    const topology = executionTopology([
      checkpoint("draw"),
      submit("image"),
      recorded("await:image", { kind: "required_failed", call_key: "image" }, state),
    ]);
    expect(topology.nodes).toContainEqual({ id: "step:2", step_index: 2 });
    expect(topology.edges).toEqual([edge("step:0", "child:1"), edge("step:0", "step:2")]);
  }
});

test("a refused submission is not promoted to a child even when the DBOS step completed", () => {
  const steps = [
    recorded("submit:image", { kind: "refused", error: { code: "JOB_CHILD_MISMATCH" } }),
    recorded("await:image", { kind: "closed" }),
  ];
  expect(executionTopology(steps)).toEqual({
    nodes: [
      { id: "step:0", step_index: 0 },
      { id: "step:1", step_index: 1 },
    ],
    edges: [edge("step:0", "step:1")],
  });
});

test("reusing the same child has distinct submission occurrences and no cyclic edge", () => {
  const topology = executionTopology([
    submit("image"),
    wait("image"),
    checkpoint("check"),
    submit("image"),
    wait("image"),
    checkpoint("store"),
  ]);
  expect(topology.nodes).toEqual([
    { id: "child:0", call_key: "image" },
    { id: "step:2", step_index: 2 },
    { id: "child:3", call_key: "image" },
    { id: "step:5", step_index: 5 },
  ]);
  expect(topology.edges).toEqual([edge("child:0", "step:2"), edge("step:2", "child:3"), edge("child:3", "step:5")]);
});

test("wait binding uses persisted child keys even if they contain commas", () => {
  const topology = executionTopology([submit("a,b"), submit("a"), submit("b"), wait("a,b"), checkpoint("store")]);
  expect(topology.edges).toEqual([edge("child:0", "step:4")]);
  expect(topology.nodes).toHaveLength(4);
});

test("a wait without matching submitted evidence remains an ordinary recorded step", () => {
  expect(executionTopology([wait("missing"), checkpoint("store")])).toEqual({
    nodes: [
      { id: "step:0", step_index: 0 },
      { id: "step:1", step_index: 1 },
    ],
    edges: [edge("step:0", "step:1")],
  });
});

test("large batches remain one fan-out and one fan-in without linking sibling tasks", () => {
  const keys = Array.from({ length: 1000 }, (_, index) => `entry:${index}`);
  const topology = executionTopology([checkpoint("plan"), ...keys.map(submit), wait(...keys), checkpoint("select")]);
  expect(topology.nodes).toHaveLength(1002);
  expect(topology.edges).toHaveLength(2000);
  expect(topology.edges.filter((item) => item.source === "step:0")).toHaveLength(1000);
  expect(topology.edges.filter((item) => item.target === "step:1002")).toHaveLength(1000);
});

describe("query-only operation interpretation", () => {
  test("only recorded submission or completed wait results bind child references", () => {
    expect(recordedOperation("submit:image", { kind: "submitted" })).toEqual({ kind: "SUBMIT", call_key: "image" });
    expect(recordedOperation("await:a,b", { kind: "done", children: { "a,b": {} } })).toEqual({
      kind: "WAIT",
      call_keys: ["a,b"],
    });
    for (const output of [null, undefined, {}, { kind: "closed" }, { kind: "refused" }, { kind: "timeout" }]) {
      expect(recordedOperation("submit:image", output)).toBeUndefined();
      expect(recordedOperation("await:image", output)).toBeUndefined();
    }
    expect(recordedOperation("draw", { kind: "submitted" })).toBeUndefined();
  });
  test("system titles leave business checkpoint keys untouched", () => {
    expect(systemStepTitle("submit:entry:0")).toBe("提交子 Job 第 1 条");
    expect(systemStepTitle("execute#2")).toBe("执行（第 2 次）");
    expect(systemStepTitle("draw")).toBeUndefined();
  });
  test("one topology node cannot claim both a checkpoint and a child", () => {
    expect(() =>
      JobExecutionTopology.parse({ nodes: [{ id: "x", step_index: 0, call_key: "a" }], edges: [] }),
    ).toThrow();
    expect(() => JobExecutionTopology.parse({ nodes: [{ id: "x" }], edges: [] })).toThrow();
  });
});
