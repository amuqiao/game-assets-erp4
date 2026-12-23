// 从模型的正式渲染记录登记交付图片，不重新启动 Blender。

import { defineJob, type GameContext, itemRef, type ProductionOutput, z } from "@erp4/sdk";
import { JOB_NAMESPACE } from "../shared/game.ts";
import { skinClassificationOf, skinClassificationParams } from "./skin/classification.ts";
import { SLOT_NAME } from "./skin/content.ts";

const imageFields = {
  model: itemRef("model_asset").meta({ title: "三维模型" }),
  render_id: z.uuid().meta({ title: "正式渲染记录" }),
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
  title: "渲染图转界面图",
  description: "登记单帧界面图，保留原始 PNG，九宫格边距为零。",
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
  title: "渲染图转游戏美术图",
  description: "将模型已有的正式渲染图登记为游戏美术图，并校验目标槽规格",
  kind: "PRODUCTION",
  product: "skin_image",
  model_render_source: true,
  max_items: 1,
  execution: "LEAF",
  inputs: ["model"],
  params: ModelSkinParams,
  execute: modelSkin,
});
