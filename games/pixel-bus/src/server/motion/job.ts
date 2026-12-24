import { defineJob, type GameContext, type ProductionOutput, type z } from "@erp4/sdk";
import { JOB_NAMESPACE } from "../../shared/game.ts";
import { readMotion } from "../../shared/motion/config.ts";
import { MotionParams, motionFromParams } from "./params.ts";

export async function generateMotion(
  _ctx: GameContext<z.output<typeof MotionParams>>,
  params: z.output<typeof MotionParams>,
): Promise<ProductionOutput> {
  const config = motionFromParams(params);
  const bytes = new TextEncoder().encode(`${JSON.stringify(config, null, 2)}\n`);
  readMotion(bytes);
  return { items: [{ attributes: { title: params.title }, content: { bytes, media_type: "application/json" } }] };
}

export const motionGenerate = defineJob({
  type: `${JOB_NAMESPACE}.motion_generate`,
  title: "程序动效制作",
  description:
    "选用已登记的画法并调整线条、节奏与动作幅度，制作一件程序动效。仅储备的版本可以预览和入库，当前合同不接收。",
  kind: "PRODUCTION",
  product: "procedural_motion",
  max_items: 1,
  execution: "LEAF",
  flow: [
    { key: "motion", title: "生成程序动效", kind: "JOB", after: [], note: "按参数生成确定性动效数据并校验交付格式。" },
  ],
  paid: false,
  inputs: ["derived_from_motion"],
  params: MotionParams,
  execute: generateMotion,
});
