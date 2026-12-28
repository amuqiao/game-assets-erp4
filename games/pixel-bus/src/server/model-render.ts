// 从模型的正式渲染记录登记交付图片，不重新启动 Blender。

import { defineJob, type GameContext, itemRef, type ProductionOutput, z } from "@erp4/sdk";
import { JOB_NAMESPACE } from "../shared/game.ts";
import { productionUsageParam } from "./content-usage.ts";
import { skinClassificationOf, skinClassificationParams } from "./skin/classification.ts";
import { imageTarget } from "./skin/target.ts";

const imageFields = {
  production_usage: productionUsageParam,
  model: itemRef("model_asset").meta({ title: "三维模型" }),
  render_id: z.uuid().meta({
    title: "模型渲染图",
    description: "仅用于普通单帧图。标题和画框请直接选用专用烘焙原件。",
    "x-parameter-role": "MODEL_RENDER",
    "x-model-field": "model",
  }),
};

export const ModelSkinParams = z.strictObject({
  ...imageFields,
  ...skinClassificationParams,
  target_slot: imageTarget("skin_image", 1).meta({
    title: "目标槽",
    description: "储备美术图",
    examples: ["home.bus"],
  }),
});
export const ModelUiParams = z.strictObject({
  ...imageFields,
  target_slot: imageTarget("ui_image", 1).meta({
    title: "目标槽",
    description: "储备界面图",
    examples: ["home.badge"],
  }),
});

async function registerImage<P extends z.output<typeof ModelUiParams>>(
  ctx: GameContext<P>,
  params: P,
  attributes: Readonly<Record<string, unknown>>,
): Promise<ProductionOutput> {
  if (!ctx.readModelRender) throw new Error("readModelRender capability is not bound");
  const result = await ctx.readModelRender();
  return {
    items: [
      {
        attributes: {
          target_slot: params.target_slot,
          production_usage: params.production_usage,
          ...attributes,
          frames: 1,
          frame_width: result.width,
          render_id: params.render_id,
          render_image_id: result.image_id,
        },
        content: { bytes: result.png, media_type: "image/png" },
      },
    ],
  };
}
type Skin = z.output<typeof ModelSkinParams>;
export function modelSkin(ctx: GameContext<Skin>, params: Skin) {
  return registerImage(ctx, params, skinClassificationOf(params));
}
export const modelUiJob = defineJob({
  type: `${JOB_NAMESPACE}.model_ui`,
  title: "模型渲染图转界面图",
  description: "将已完成的模型渲染图保存为单帧界面图。首页标题请选择「三维标题制作」。",
  kind: "PRODUCTION",
  product: "ui_image",
  model_render_source: true,
  max_items: 1,
  execution: "LEAF",
  inputs: ["model"],
  params: ModelUiParams,
  execute: (ctx, p) => registerImage(ctx, p, { slice_top: 0, slice_right: 0, slice_bottom: 0, slice_left: 0 }),
});
export const modelSkinJob = defineJob({
  type: `${JOB_NAMESPACE}.model_skin`,
  title: "模型渲染图转游戏美术图",
  description: "选用模型已完成的渲染图，保存为单帧美术图。画框须离线烘焙并登记原图，不能通过普通渲染转图交付。",
  kind: "PRODUCTION",
  product: "skin_image",
  model_render_source: true,
  max_items: 1,
  execution: "LEAF",
  inputs: ["model"],
  params: ModelSkinParams,
  execute: modelSkin,
});
