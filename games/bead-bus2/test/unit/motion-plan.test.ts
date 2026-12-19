import { invokeTool } from "@erp4/sdk";
import { runJob } from "@erp4/sdk/testing";
import { expect, test } from "vitest";
import { beadBus2Game } from "../../module.ts";
import { motionPlanTool } from "../../src/server/tools/motion-plan.ts";

const request = { title: "像素心小巴", template: "heart_bus", ink: "#FFE180", stroke: 105, speed: 85, amplitude: 110 };

test("the read-only plan produces an accepted job body without changing parameters", async () => {
  const planned = invokeTool(motionPlanTool, request);
  expect(planned).toEqual({ kind: "OK", output: { job: { type: "bead_bus2.motion_generate", params: request } } });
  expect(invokeTool(motionPlanTool, request)).toEqual(planned);
  const result = await runJob(beadBus2Game, "bead_bus2.motion_generate", request);
  expect(result.output?.items).toHaveLength(1);
});

test("the plan rejects unsupported templates, arbitrary code and invalid tuning", () => {
  for (const change of [
    { template: "remote" },
    { script: "alert(1)" },
    { speed: 55.5 },
    { amplitude: -5 },
    { ink: "red" },
  ])
    expect(invokeTool(motionPlanTool, { ...request, ...change }).kind).toBe("INPUT_INVALID");
});

test("a source reference is kept as data until production admission", () => {
  const source = "0193a000-0000-7000-8000-00000000000a";
  expect(invokeTool(motionPlanTool, { ...request, derived_from_motion: source })).toMatchObject({
    kind: "OK",
    output: { job: { params: { derived_from_motion: source } } },
  });
});
