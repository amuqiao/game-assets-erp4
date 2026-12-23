// 只计算生产参数，不建任务、不查询库存。来源与游戏归属由 submitJob 再次检查。

import { defineTool, z } from "@erp4/sdk";
import { JOB_NAMESPACE } from "../../shared/game.ts";
import { MotionParams } from "../motion/params.ts";

const params = MotionParams.extend({ derived_from_motion: z.uuid().optional().meta({ title: "来源动效 ID" }) });
export const motionPlanTool = defineTool({
  name: "motion_plan",
  title: "生成程序动效生产计划",
  description:
    "选择内置动效模板和颜色、线宽、速度、幅度，生成一份 submitJob 请求体。纯计算，不提交任务或创建素材。来源 ID 的存在与归属在提交时检查。",
  input: params,
  output: z.strictObject({ job: z.strictObject({ type: z.literal(`${JOB_NAMESPACE}.motion_generate`), params }) }),
  run: (params) => ({ job: { type: `${JOB_NAMESPACE}.motion_generate` as const, params } }),
  examples: [
    { title: "小猫扑像素 · 暖黄", template: "cat_pixel", ink: "#FFD36A", stroke: 110, speed: 90, amplitude: 100 },
    { title: "像素心小巴", template: "heart_bus", ink: "#ffffff", stroke: 100, speed: 100, amplitude: 100 },
  ],
});
