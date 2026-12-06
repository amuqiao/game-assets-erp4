// 最终生图提示词（B2-0005 §3.5，R61、R63）：由代码确定性拼成，只写程序给的事实与硬约束——构图（透明留空或铺满）、颜色数、
// 写画面模型写的主体与背景原文、由格子推出的最小形状与描边（约 2 格、1 格，换算成占画宽的比例）、不画像素网格珠子等硬约束
// 与用户裁定的画面禁令；画法句（与分块背景的背景句）由画风工艺提供（`craft.ts`，R65）。画什么都在写画面时由
// 模型决定，这里不加内容判断。颜色句是全文第一处「N … colors」且
// N = P（假供应商 `fake-multi` 按它画色数，ADR-0019 §2）。
import { SplitMix64 } from "../../../shared/index.ts";
import type { ArtSize } from "../sizes.ts";
import type { PromptCraft } from "./craft.ts";

/** 改模板、拼装骨架任一处即 +1（接着扩写的第 11 版往下数；第 19–21 版是只在调优中试过、未采用的版本）；记进画作属性
 * `prompt_version`。第 24 版起画法句由画风工艺提供，工艺各自记版本。 */
export const PROMPT_VERSION = 24;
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

/** 看得清的最小形状与间隙约 2 格、描边约 1 格（按格子推，换算成占画宽的百分比）。 */
const SHAPE_CELLS = 2;
const LINE_CELLS = 1;
const percentOfWidth = (cells: number, width: number) => `${Math.round((cells * 1000) / width) / 10}%`;

/**
 * 拼最终提示词（确定性）。留空要透明背景、只画主体；铺满要不透明整张插画，背景按写画面的 `sceneEn` 画几块大形状，
 * 为空就是一种纯色（工艺给了背景句时用工艺的）。都要「为网格设计的插画」：主体大、形状大、粗描边、平涂，不画像素、网格与珠子（成格是程序的事：
 * 模型画的珠子与格子对不齐，珠间缝会把格染暗）。
 */
export function assemblePrompt(
  size: ArtSize,
  colors: number,
  subjectEn: string,
  sceneEn: string | null,
  bans: readonly string[],
  craft: PromptCraft,
): string {
  if (!craft.meta.compositions.includes(size.composition))
    throw new RangeError(`prompt craft ${craft.key} does not fit ${size.composition}`);
  const { width, height } = size;
  const transparent = size.composition === "SUBJECT";
  const sentence = (text: string) => text.trim().replace(/\.+$/, "");
  const drawn = craft({ composition: size.composition, line: percentOfWidth(LINE_CELLS, width), scene_en: sceneEn });
  const background =
    drawn.background ??
    (sceneEn === null
      ? "Background: one plain flat color."
      : `Background: ${sentence(sceneEn)}, drawn as a few big simple shapes.`);
  // 颜色句在画面描述之前：描述是模型写的，可能含「3 colors」之类，不能抢先成为第一处「N colors」。
  return [
    transparent
      ? "A cute cartoon illustration of one subject alone, centered and large, on a fully transparent background with an empty margin around it: no background color, no shadow, no ground, no frame."
      : "A cute cartoon illustration, the whole canvas filled edge to edge, with an opaque background.",
    `Use exactly ${colors} distinct colors ${transparent ? "for the subject" : "in total, background included"}, all flat.`,
    `Subject, very large, filling most of the picture: ${sentence(subjectEn)}.`,
    ...(transparent ? [] : [background]),
    `It must stay clear and readable when shrunk to a tiny ${width} by ${height} pixel thumbnail: every shape and every gap between shapes at least ${percentOfWidth(SHAPE_CELLS, width)} of the picture width; leave out anything smaller.`,
    drawn.style,
    `${["A smooth, clean illustration: no pixels, no grid, no dots, no beads, no halftone, no texture, no tiny details, no text, no frame", ...bans.map((b) => `no ${b}`)].join(", ")}.`,
  ].join("\n");
}
