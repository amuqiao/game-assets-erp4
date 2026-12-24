import { invokeTool } from "@erp4/sdk";
import { runJob } from "@erp4/sdk/testing";
import { expect, test } from "vitest";
import { pixelBusGame } from "../../module.ts";
import { motionPlanTool } from "../../src/server/tools/motion-plan.ts";

const request = { title: "像素心小巴", template: "heart_bus", ink: "#FFE180", stroke: 105, speed: 85, amplitude: 110 };

test("the read-only plan produces an accepted job body without changing parameters", async () => {
  const planned = invokeTool(motionPlanTool, request);
  expect(planned).toEqual({
    kind: "OK",
    output: { job: { type: "pixel_bus.motion_generate", params: request }, delivery: { slots: [], version: 2 } },
  });
  expect(invokeTool(motionPlanTool, request)).toEqual(planned);
  const result = await runJob(pixelBusGame, "pixel_bus.motion_generate", request);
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

test("motion delivery checks exact template and tuning while allowing ink changes", () => {
  for (const [template, speed, version, slots] of [
    ["cat_pixel", 100, 1, ["departure"]],
    ["cat_pixel", 105, 2, []],
    ["line_bus", 100, 1, []],
  ] as const) {
    expect(invokeTool(motionPlanTool, { title: "测试", template, ink: "#123456", speed })).toMatchObject({
      kind: "OK",
      output: { delivery: { version, slots } },
    });
  }
});
