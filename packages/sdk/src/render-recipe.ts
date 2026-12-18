// 渲染配方只保存单张出图的数据。校验和量测均为同步纯函数，不读取文件或启动执行器。
import { z } from "zod";

export const RENDER_RECIPE_MAX_BYTES = 16 * 1024;
const DIMENSION_MAX = 4096;
const PURPOSES = [
  { value: "PREVIEW", title: "预览" },
  { value: "RENDER", title: "正式出图" },
] as const;
const PROJECTIONS = [
  { value: "ORTHOGRAPHIC", title: "正交" },
  { value: "PERSPECTIVE", title: "透视" },
] as const;
const LIGHTS = [
  { value: "STUDIO", title: "摄影棚" },
  { value: "DAYLIGHT", title: "日光" },
] as const;

/** 第一版仅描述一张视角图。未知字段和可执行内容均不在数据合同内。 */
export const RenderRecipeContent = z.strictObject({
  version: z.literal(1),
  purpose: z.enum(PURPOSES.map((entry) => entry.value)),
  projection: z.enum(PROJECTIONS.map((entry) => entry.value)),
  yaw_deg: z.number().min(-180).max(180),
  pitch_deg: z.number().min(-90).max(90),
  light: z.enum(LIGHTS.map((entry) => entry.value)),
  pixel_width: z.int().min(1).max(DIMENSION_MAX),
  pixel_height: z.int().min(1).max(DIMENSION_MAX),
  transparent: z.boolean(),
});
export type RenderRecipeContent = z.output<typeof RenderRecipeContent>;

export function decodeRenderRecipe(bytes: Uint8Array): RenderRecipeContent {
  if (bytes.byteLength > RENDER_RECIPE_MAX_BYTES) throw new RangeError("Render recipe exceeds byte limit");
  const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  return RenderRecipeContent.parse(value);
}
