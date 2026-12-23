import { defineJob, type GameContext, type ProductionOutput, type z } from "@erp4/sdk";
import { JOB_NAMESPACE } from "../../shared/game.ts";
import { motionConfig, readMotion } from "../../shared/motion/config.ts";
import type { MotionTemplate } from "../../shared/motion/manifest.ts";
import { MotionParams } from "./params.ts";

export async function generateMotion(
  _ctx: GameContext<z.output<typeof MotionParams>>,
  params: z.output<typeof MotionParams>,
): Promise<ProductionOutput> {
  const config = motionConfig(params.template as MotionTemplate, params.ink, {
    stroke: params.stroke,
    speed: params.speed,
    amplitude: params.amplitude,
  });
  const bytes = new TextEncoder().encode(`${JSON.stringify(config, null, 2)}\n`);
  readMotion(bytes);
  return { items: [{ attributes: { title: params.title }, content: { bytes, media_type: "application/json" } }] };
}

export const motionGenerate = defineJob({
  type: `${JOB_NAMESPACE}.motion_generate`,
  title: "程序动效制作",
  description: "选用已登记的画法并调整线条、节奏与动作幅度，生成可独立预览和交付的一件程序动效。",
  kind: "PRODUCTION",
  product: "procedural_motion",
  max_items: 1,
  execution: "LEAF",
  paid: false,
  inputs: ["derived_from_motion"],
  params: MotionParams,
  execute: generateMotion,
});
