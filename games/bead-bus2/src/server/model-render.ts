// 游戏只声明用途、来源和产件。镜像与进程生命周期由平台执行能力负责。
import { defineJob, defineProduct, type GameContext, itemRef, type ProductionOutput, z } from "@erp4/sdk";
import { decodePng, PngError } from "@erp4/sdk/png";
import { FRAME_SIDE_MAX, measureStrip, SLOT_NAME } from "./skin/content.ts";

const sources = [
  {
    role: "model",
    title: "三维模型",
    product: "model_asset",
    required: true,
    required_on_restore: true,
    production_only: true,
  },
  {
    role: "recipe",
    title: "渲染配方",
    product: "render_recipe",
    required: true,
    required_on_restore: true,
    production_only: true,
  },
] as const;

export const modelPreview = defineProduct({
  id: "model_preview",
  title: "模型预览",
  description: "从模型与配方生成的评审图，可按来源查询不同视角",
  attributes: [
    {
      name: "name",
      title: "名称",
      type: "STRING",
      source: "GIVEN",
      required: true,
      constraints: { min_length: 1, max_length: 120 },
      key: true,
    },
    { name: "render_image_id", title: "渲染环境", type: "STRING", source: "PRODUCED", required: false },
    { name: "width", title: "宽", type: "INTEGER", source: "MEASURED", required: true, unit: "px", key: true },
    { name: "height", title: "高", type: "INTEGER", source: "MEASURED", required: true, unit: "px", key: true },
    { name: "alpha", title: "透明", type: "BOOLEAN", source: "MEASURED", required: true },
  ],
  title_attribute: "name",
  summary_attributes: ["width", "height", "alpha"],
  media: { content: ["image/png"] },
  sources,
  validate_content(bytes, attributes) {
    if (typeof attributes.render_image_id !== "string" || !/^sha256:[a-f0-9]{64}$/.test(attributes.render_image_id))
      return ["模型预览缺少有效的渲染环境"];
    try {
      decodePng(bytes, { max_dimension: 4096 });
      return [];
    } catch (error) {
      if (error instanceof PngError) return ["模型预览不是有效的 PNG"];
      throw error;
    }
  },
  measure_content: measureStrip,
});

const inputParams = {
  model: itemRef("model_asset").meta({ title: "三维模型" }),
  recipe: itemRef("render_recipe").meta({ title: "渲染配方" }),
};
export const ModelPreviewParams = z.strictObject({
  ...inputParams,
  name: z.string().trim().min(1).max(120).meta({ title: "预览名称" }),
});
export const ModelRenderParams = z.strictObject({
  ...inputParams,
  target_slot: z.string().regex(SLOT_NAME).meta({ title: "目标槽" }),
});

export async function previewModel(
  ctx: GameContext<z.output<typeof ModelPreviewParams>>,
  params: z.output<typeof ModelPreviewParams>,
): Promise<ProductionOutput> {
  if (!ctx.renderModel) throw new Error("renderModel capability is not bound");
  const result = await ctx.renderModel();
  return {
    items: [
      {
        attributes: { name: params.name, render_image_id: result.image_id },
        content: { bytes: result.png, media_type: "image/png" },
      },
    ],
  };
}

export async function renderModelSkin(
  ctx: GameContext<z.output<typeof ModelRenderParams>>,
  params: z.output<typeof ModelRenderParams>,
): Promise<ProductionOutput> {
  if (!ctx.renderModel) throw new Error("renderModel capability is not bound");
  const result = await ctx.renderModel();
  return {
    items: [
      {
        attributes: {
          target_slot: params.target_slot,
          frames: 1,
          frame_width: result.width,
          render_image_id: result.image_id,
        },
        content: { bytes: result.png, media_type: "image/png" },
      },
    ],
  };
}

export const modelPreviewJob = defineJob({
  type: "bead_bus2.model_preview",
  title: "模型预览生成",
  description: "从指定模型与预览配方生成单张评审图",
  kind: "PRODUCTION",
  product: "model_preview",
  model_render: "preview",
  model_render_max_dimension: 4096,
  max_items: 1,
  execution: "LEAF",
  inputs: ["model", "recipe"],
  params: ModelPreviewParams,
  timeout_ms: 160_000,
  execute: previewModel,
});
export const modelRenderJob = defineJob({
  type: "bead_bus2.model_render",
  title: "模型正式出图",
  description: "从指定模型与正式配方生成单帧皮肤图",
  kind: "PRODUCTION",
  product: "skin_image",
  model_render: "render",
  model_render_max_dimension: FRAME_SIDE_MAX,
  max_items: 1,
  execution: "LEAF",
  inputs: ["model", "recipe"],
  params: ModelRenderParams,
  timeout_ms: 160_000,
  execute: renderModelSkin,
});
