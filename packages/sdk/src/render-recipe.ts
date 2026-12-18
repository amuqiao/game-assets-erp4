// 渲染配方只保存单张出图的数据。校验和量测均为同步纯函数，不读取文件或启动执行器。
import { z } from "zod";
import type { AttributeDeclaration } from "./attributes.ts";
import { defineProduct } from "./products.ts";

export const RENDER_RECIPE_MAX_BYTES = 16 * 1024;
const DIMENSION_MAX = 4096;
const PURPOSES = [
  { value: "preview", title: "预览" },
  { value: "render", title: "正式出图" },
] as const;
const PROJECTIONS = [
  { value: "orthographic", title: "正交" },
  { value: "perspective", title: "透视" },
] as const;
const LIGHTS = [
  { value: "studio", title: "摄影棚" },
  { value: "daylight", title: "日光" },
] as const;

/** 第一版仅描述一张视角图。未知字段和可执行内容均不在数据合同内。 */
export const RenderRecipeContent = z.strictObject({
  version: z.literal(1),
  purpose: z.enum(PURPOSES.map((entry) => entry.value)),
  projection: z.enum(PROJECTIONS.map((entry) => entry.value)),
  yaw_deg: z.number().min(-180).max(180),
  pitch_deg: z.number().min(-90).max(90),
  light: z.enum(LIGHTS.map((entry) => entry.value)),
  width: z.int().min(1).max(DIMENSION_MAX),
  height: z.int().min(1).max(DIMENSION_MAX),
  transparent: z.boolean(),
});
export type RenderRecipeContent = z.output<typeof RenderRecipeContent>;

export function decodeRenderRecipe(bytes: Uint8Array): RenderRecipeContent {
  if (bytes.byteLength > RENDER_RECIPE_MAX_BYTES) throw new RangeError("Render recipe exceeds byte limit");
  const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  return RenderRecipeContent.parse(value);
}

const attributes: readonly AttributeDeclaration[] = [
  { name: "name", title: "名称", type: "STRING", constraints: { min_length: 1 }, required: true, source: "GIVEN" },
  { name: "version", title: "格式版本", type: "INTEGER", required: true, source: "MEASURED" },
  { name: "purpose", title: "用途", type: "ENUM", enum_values: PURPOSES, required: true, source: "MEASURED" },
  {
    name: "projection",
    title: "投影",
    type: "ENUM",
    enum_values: PROJECTIONS,
    required: true,
    source: "MEASURED",
    key: true,
  },
  { name: "yaw_deg", title: "水平角度", type: "DECIMAL", unit: "°", required: true, source: "MEASURED" },
  { name: "pitch_deg", title: "俯仰角度", type: "DECIMAL", unit: "°", required: true, source: "MEASURED" },
  { name: "light", title: "灯光", type: "ENUM", enum_values: LIGHTS, required: true, source: "MEASURED" },
  { name: "width", title: "宽", type: "INTEGER", unit: "px", required: true, source: "MEASURED", key: true },
  { name: "height", title: "高", type: "INTEGER", unit: "px", required: true, source: "MEASURED", key: true },
  { name: "transparent", title: "透明背景", type: "BOOLEAN", required: true, source: "MEASURED" },
];

export const renderRecipe = defineProduct({
  id: "render_recipe",
  title: "渲染配方",
  description: "单张视角图的相机、灯光与输出规格，登记配方后可独立查询和导出",
  attributes,
  title_attribute: "name",
  summary_attributes: ["purpose", "projection", "width", "height"],
  media: {
    content: ["application/json"],
    max_bytes: RENDER_RECIPE_MAX_BYTES,
    fields: attributes
      .filter((attribute) => attribute.source === "MEASURED")
      .map((attribute) => ({ key: attribute.name, title: attribute.title })),
  },
  importable: true,
  validate_content: (bytes, given) => {
    if (typeof given.name !== "string" || given.name.trim() === "") return ["配方名称不能为空"];
    try {
      decodeRenderRecipe(bytes);
      return [];
    } catch (error) {
      if (error instanceof z.ZodError)
        return error.issues.map((issue) => `渲染配方的${issue.path.join(".") || "根对象"}不符合规格`);
      if (error instanceof RangeError) return [`渲染配方原件不能超过 ${RENDER_RECIPE_MAX_BYTES} 字节`];
      if (error instanceof TypeError || error instanceof SyntaxError) return ["渲染配方必须是有效的 UTF-8 JSON"];
      throw error;
    }
  },
  measure_content: decodeRenderRecipe,
});
