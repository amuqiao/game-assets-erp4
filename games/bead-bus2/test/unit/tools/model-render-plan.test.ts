import { invokeTool } from "@erp4/sdk";
import { expect, test } from "vitest";
import { modelRenderPlanTool } from "../../../src/server/tools/model-render-plan.ts";

const model = "0193a000-0000-7000-8000-00000000000a";
const recipe = {
  version: 1,
  purpose: "RENDER",
  projection: "ORTHOGRAPHIC",
  yaw_deg: -42,
  pitch_deg: 20,
  pixel_width: 512,
  pixel_height: 256,
  light: "STUDIO",
  transparent: true,
};
const request = {
  models: [model, model.replace(/a$/, "b")],
  views: [
    { name: "首页", recipe },
    { name: "商店", recipe: { ...recipe, yaw_deg: 0 } },
  ],
};
test("a read-only plan yields reproducible submitJob bodies for every model and view", () => {
  const output = invokeTool(modelRenderPlanTool, request);
  expect(output).toEqual({
    kind: "OK",
    output: {
      jobs: request.models.flatMap((model) =>
        request.views.map((view) => ({ type: "production.render_model", params: { model, ...view } })),
      ),
    },
  });
  expect(invokeTool(modelRenderPlanTool, request)).toEqual(output);
});
test("plans reject duplicates, excessive counts, unsupported parameters and oversized formal images", () => {
  for (const input of [
    { ...request, models: [model, model.toUpperCase()] },
    { ...request, views: [...request.views, ...request.views] },
    { ...request, views: [{ name: "X", recipe: { ...recipe, pixel_width: 2049 } }] },
    { ...request, views: [{ name: "X", recipe: { ...recipe, script: "file.py" } }] },
    { ...request, views: Array.from({ length: 101 }, (_, i) => ({ name: String(i), recipe })) },
  ]) {
    expect(invokeTool(modelRenderPlanTool, input).kind).toBe("INPUT_INVALID");
  }
});
