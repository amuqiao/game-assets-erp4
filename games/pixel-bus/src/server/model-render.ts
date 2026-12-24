// 从模型的正式渲染记录登记交付图片，不重新启动 Blender。

import { defineJob, type GameContext, itemRef, type ProductionOutput, z } from "@erp4/sdk";
import { JOB_NAMESPACE } from "../shared/game.ts";
import { skinClassificationOf, skinClassificationParams } from "./skin/classification.ts";
import { SLOT_NAME } from "./skin/content.ts";

const imageFields = {
  model: itemRef("model_asset").meta({ title: "三维模型" }),
  render_id: z.uuid().meta({
    title: "模型渲染图",
    description: "只可选用正式渲染图。预览和烘焙记录可在模型详情中查看。",
    "x-parameter-role": "MODEL_RENDER",
    "x-model-field": "model",
  }),
};
const slot = z.string().regex(SLOT_NAME);
export const ModelSkinParams = z.strictObject({
  ...imageFields,
  ...skinClassificationParams,
  target_slot: slot
    .refine((v) => v !== "home.title", "首页标题属于界面图")
    .meta({ title: "目标槽", description: "画作边框", examples: ["art.border"] }),
});
export const ModelUiParams = z.strictObject({
  ...imageFields,
  target_slot: slot
    .refine((v) => v !== "art.border", "画框属于游戏美术图")
    .meta({ title: "目标槽", description: "首页标题", examples: ["home.title"] }),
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
  description: "选用模型已完成的渲染图，保存为单帧界面图，保留原图与模型来源。",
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
  description: "选用模型已完成的渲染图，保存为游戏美术图并检查交付规格，无需重新渲染。",
  kind: "PRODUCTION",
  product: "skin_image",
  model_render_source: true,
  max_items: 1,
  execution: "LEAF",
  inputs: ["model"],
  params: ModelSkinParams,
  execute: modelSkin,
});
