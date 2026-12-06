// 文本模型链路的请求共用部分：调色板说明、背景花纹的输出结构、JSON Schema 的生成与输出的严格校验。
import { z } from "@erp4/sdk";
import { PALETTE } from "../../../../shared/palette.ts";
import { ART_TITLE_MAX } from "../../../job-schemas.ts";
import { GROUND_KINDS, SCATTER_KINDS } from "./background.ts";

export const PALETTE_KEYS = PALETTE.map((c) => c.key) as [string, ...string[]];
export const PaletteKey = z.enum(PALETTE_KEYS);

/** 给模型看的调色板：一行一色「键 #hex 中文名」。 */
export const paletteText = (): string => PALETTE.map((c) => `${c.key} ${c.hex} ${c.title}`).join("\n");

/** 背景花纹：底纹（种类、1–3 色、尺度）与点缀（种类、1–4 色、间距）。 */
export const BackgroundOut = z.strictObject({
  ground: z.enum(GROUND_KINDS),
  ground_colors: z.array(PaletteKey).min(1).max(3),
  ground_scale: z.int().min(2).max(10),
  scatter: z.enum(SCATTER_KINDS),
  scatter_colors: z.array(PaletteKey).min(1).max(4),
  scatter_spacing: z.int().min(2).max(8),
});

export const BACKGROUND_HELP = [
  "background: the program fills the whole canvas behind the subject with a busy, cheerful pattern in two layers.",
  "- ground: stripes (diagonal bands), checks (squares), waves (wavy horizontal bands) or plain; ground_colors: 1-3 colors used in turn; ground_scale: band width or square size, 2-10 cells. Prefer stripes, checks or waves with 2-3 colors: a single plain color looks empty.",
  "- scatter: confetti (small 2-3 cell bits), stars (5-cell plus stars), dots (2x2 polka dots) or none, sprinkled over the ground; scatter_colors: 1-4 colors; scatter_spacing: 2-8 cells.",
  "- Background colors must contrast with the subject's main colors so the subject stands out.",
].join("\n");

/** zod → 给 `texts.generate` 的 JSON Schema（去掉方言声明）。 */
export function jsonSchemaOf(schema: z.ZodType): Readonly<Record<string, unknown>> {
  const { $schema: _dialect, ...rest } = z.toJSONSchema(schema) as Record<string, unknown>;
  return rest;
}

/** zod 校验失败的原因（中文前缀 + 路径），最多列 `limit` 条。 */
export function issuesOf(error: z.ZodError, limit = 8): string[] {
  const all = error.issues.map((i) => `结构不合：${i.path.map(String).join(".") || "(根)"}：${i.message}`);
  return all.length > limit ? [...all.slice(0, limit), `另有 ${all.length - limit} 处`] : all;
}

/** 名称：去首尾空白后 1–ART_TITLE_MAX 字；不合格返回原因。 */
export function titleProblem(title: string): string | null {
  const t = title.trim();
  return t.length < 1 || t.length > ART_TITLE_MAX ? `名称 ${t.length} 字，须 1–${ART_TITLE_MAX} 字` : null;
}
