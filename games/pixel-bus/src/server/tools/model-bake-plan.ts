import { defineTool, z } from "@erp4/sdk";
import { BakeParams, BakeRequest, bakePlan } from "../bake-plan.ts";

export const modelBakePlanTool = defineTool({
  name: "model_bake_plan",
  title: "专用烘焙制作计划",
  description:
    "核对画框、车队和乘客的制作参数、输出规格及可用册位。position 为空表示仅供储备。车队和乘客通过整套外观任务生产，画框由指定制作机签样。查询不运行 Blender。",
  input: BakeRequest,
  output: BakeParams.extend({
    name: z.string(),
    position: z.string().nullable(),
    reference: z.boolean(),
    outputs: z.array(
      z.strictObject({
        role: z.string(),
        target: z.string(),
        width: z.int().positive(),
        height: z.int().positive(),
        frames: z.int().positive(),
        layers: z.array(z.string()),
      }),
    ),
  }),
  run: bakePlan,
  examples: [
    { craft: "frame", style: "winter" },
    { craft: "fleet", style: "tour" },
    { craft: "passengers", style: "kitten" },
  ],
});
