// 最终生图提示词（B2-0005 §3.5，R61）：由代码确定性拼成，只写程序给的事实与硬约束——W×H 像素格、透明留空或铺满、
// 颜色数与 25 色色卡、写画面模型写的主体与其余部分原文、不抖动等硬约束与用户裁定的画面禁令。画什么、多复杂、背景怎么
// 填都在写画面时由模型决定，这里不加内容判断。颜色句是全文第一处「N … colors」且 N = P（假供应商 `fake-multi` 按它
// 画色数，ADR-0019 §2）。
import { SplitMix64 } from "../../../shared/index.ts";
import type { ArtSize } from "../sizes.ts";
import { PROMPT_PALETTE } from "./palette-names.ts";

/** 改模板、拼装任一处即 +1（接着扩写的第 11 版往下数）；记进画作属性 `prompt_version`。 */
export const PROMPT_VERSION = 18;
/** 最终生图提示词的长度上限（`images.generate` 收 4 000）。 */
export const FINAL_PROMPT_MAX = 3_800;

/** 不填色数时由种子抽 P 的盐：与抽角色、搭配的随机流分开，改一边不牵动另一边。 */
const COLORS_SALT = 0x636f6c6f72n;

/**
 * 提示词颜色数 P（R43）：不跟尺寸绑死——给了就用，没给由种子在该尺寸的颜色区间里均匀抽一个，让画作库的色数有多有少；
 * 难度在出关时定（按规格合并到 N），画作色数只是上限，易关挑天生少色的画、合并少、画面干净。
 */
export function promptColors(size: ArtSize, colors: number | undefined, seed: number): number {
  if (colors !== undefined) return colors;
  const { min, max } = size.colors;
  return min + new SplitMix64(BigInt(seed) ^ COLORS_SALT).below(max - min + 1);
}

/**
 * 拼最终提示词（确定性）。透明留空时生图请求同时要 `background: transparent`，铺满时要 `opaque`（R60）；透明留空没有
 * 其余部分，`sceneEn` 只在铺满时写。
 */
export function assemblePrompt(
  size: ArtSize,
  colors: number,
  subjectEn: string,
  sceneEn: string | null,
  bans: readonly string[],
): string {
  const { width, height } = size;
  const transparent = size.composition === "SUBJECT";
  const palette = PROMPT_PALETTE.map((c) => `${c.name} ${c.hex}`).join(", ");
  const sentence = (text: string) => text.trim().replace(/\.+$/, "");
  // 颜色句在画面描述之前：描述是模型写的，可能含「3 colors」之类，不能抢先成为第一处「N colors」。
  return [
    `${width}x${height} pixel art: the whole picture is a grid of exactly ${width} columns by ${height} rows of square pixels, each pixel one flat color.`,
    `Draw it as a tiny ${width}x${height} game sprite enlarged so each pixel is a big square block: every part is one flat color with no texture, pattern or shading inside it; not a detailed illustration in a pixel style.`,
    transparent
      ? "One subject alone, centered, on a fully transparent background with an empty margin around it: no background color, no shadow, no ground, no frame."
      : "The picture fills the whole canvas edge to edge: no empty, white or transparent area around it.",
    `Use exactly ${colors} distinct colors ${transparent ? "for the subject" : "in total"}, all flat, chosen from this palette: ${palette}.`,
    `Subject: ${sentence(subjectEn)}.`,
    ...(sceneEn === null || transparent ? [] : [`Around the subject: ${sentence(sceneEn)}.`]),
    `${["no dithering, no single-pixel noise, no texture inside shapes, no gradients, no soft shading", ...bans.map((b) => `no ${b}`)].join(", ")}.`,
  ].join("\n");
}
