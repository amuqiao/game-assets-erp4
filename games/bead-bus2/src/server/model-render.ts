// 从模型的正式渲染记录登记皮肤，不重新启动 Blender。
import { defineJob, type GameContext, itemRef, type ProductionOutput, z } from "@erp4/sdk";
import { SLOT_NAME } from "./skin/content.ts";

export const ModelSkinParams = z.strictObject({
  model: itemRef("model_asset").meta({ title: "三维模型" }),
  render_id: z.uuid().meta({ title: "正式渲染记录" }),
  target_slot: z.string().regex(SLOT_NAME).meta({ title: "目标槽" }),
});
export async function modelSkin(
  ctx: GameContext<z.output<typeof ModelSkinParams>>,
  params: z.output<typeof ModelSkinParams>,
): Promise<ProductionOutput> {
  if (!ctx.readModelRender) throw new Error("readModelRender capability is not bound");
  const result = await ctx.readModelRender();
  return {
    items: [
      {
        attributes: {
          target_slot: params.target_slot,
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
export const modelSkinJob = defineJob({
  type: "bead_bus2.model_skin",
  title: "渲染图转皮肤",
  description: "将模型已有的正式渲染图登记为皮肤，并校验目标槽规格",
  kind: "PRODUCTION",
  product: "skin_image",
  model_render_source: true,
  max_items: 1,
  execution: "LEAF",
  inputs: ["model"],
  params: ModelSkinParams,
  execute: modelSkin,
});
