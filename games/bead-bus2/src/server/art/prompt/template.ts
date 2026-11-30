// `template` 策略（B2-0005 §3.3）：B2-0005 §3.6 的两套模板，不扩写，作调优的对照基线。从 `pipeline.ts` 原样搬来，输出与
// 搬迁前逐字节一致（测试比对搬迁前的输出）。
import type { ArtSize } from "../sizes.ts";
import type { PromptStrategy } from "./types.ts";

export const TEMPLATE_VERSION = 1;

/**
 * 生图提示词（B2-0005 §3）：17×18 用单主体模板（品红纯色背景、四周留边），其余用铺满场景模板；颜色数 P 取该预设颜色
 * 区间的上限（R25、R43）。场景模板要求恰好 P 种互相分明的平涂色、天空 / 地面 / 主要物体各 2–3 个色调、背景分层
 * （RS-04：通用生图大尺寸只用到上限一半多的颜色）。
 */
export function artPrompt(subjectEn: string, styleHint: string | undefined, size: ArtSize): string {
  const subject = styleHint === undefined ? subjectEn : `${subjectEn}, ${styleHint}`;
  const p = size.colors.max;
  if (size.composition === "SUBJECT")
    return [
      `${subject}. Pixel-art style flat icon of a single simple subject for a ${size.width}x${size.height} bead grid,`,
      "drawn in large blocks (about 9x9 blocks across the whole canvas), centered,",
      "the subject filling about 70% of the canvas with an empty margin on all sides,",
      "on a plain solid magenta (#FF00FF) background: one flat color, no gradient, no shadow, no ground, no frame.",
      `Use exactly ${p} distinct flat colors in bold, clearly separated color blocks, no gradients or soft shading,`,
      "a dark outline one block thick, no text, no tiny details, no faces or eyes, no dense dots, no holes.",
    ].join("\n");
  return [
    `${subject}. Pixel-art style flat scene for a ${size.width}x${size.height} bead grid, filling the entire canvas edge to edge,`,
    `drawn in large blocks (about ${Math.ceil(size.width / 2)}x${Math.ceil(size.height / 2)} blocks across the whole canvas): a few big objects overlapping`,
    "a layered background (far, middle and near bands such as sky, hills, ground or water), no empty space, no border.",
    `Use exactly ${p} distinct flat colors in total including the background, every one clearly different from the others:`,
    "give the sky, the ground and each main object two or three distinct tones each (light, mid and dark flat areas),",
    "so the whole palette is used; bold, clearly separated color blocks, every color covering a visible area,",
    "no gradients or soft shading, dark outlines one block thick, no text, no tiny details, no faces or eyes, no dense dots.",
  ].join("\n");
}

export const templateStrategy: PromptStrategy = {
  name: "template",
  version: TEMPLATE_VERSION,
  expansion: () => null,
  build: (input) => ({
    ok: true,
    prompt: artPrompt(input.theme.subject_en, input.theme.style_hint ?? undefined, input.size),
    plan: null,
  }),
};
