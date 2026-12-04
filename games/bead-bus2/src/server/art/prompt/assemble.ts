// 最终生图提示词（B2-0005 §3.5）：由代码确定性拼成——构图与块数（铺满时背景是重复的大花纹，照竞品：角色简单、颜色主要
// 来自背景花纹）、英文画面描述原文、画面设定、颜色数与 25 色色卡、硬约束
// 与用户裁定的画面禁令。颜色句是全文第一处「N … colors」且 N = P（假供应商 `fake-multi` 按它画色数，ADR-0019 §2）。
import { SplitMix64 } from "../../../shared/index.ts";
import type { Mood, Season, TimeOfDay } from "../../vocab.ts";
import type { ArtSize } from "../sizes.ts";
import { PROMPT_PALETTE } from "./palette-names.ts";

/** 改模板、拼装任一处即 +1（接着扩写的第 11 版往下数）；记进画作属性 `prompt_version`。 */
export const PROMPT_VERSION = 13;
/** 最终生图提示词的长度上限（`images.generate` 收 4 000）。 */
export const FINAL_PROMPT_MAX = 3_800;

/** 画面设定：时间、季节天气、氛围；没选的为 null。 */
export interface PromptSetting {
  readonly time_of_day: TimeOfDay | null;
  readonly season: Season | null;
  readonly mood: Mood | null;
}
export const NO_SETTING: PromptSetting = { time_of_day: null, season: null, mood: null };

const SETTING_WORDS = {
  time_of_day: { day: "in bright daylight", dusk: "at dusk", night: "at night" },
  season: {
    spring: "in spring",
    summer: "in summer",
    autumn: "in autumn",
    winter: "in winter",
    snow: "in falling snow",
    rain: "in the rain",
  },
  mood: { cozy: "cozy", lively: "lively", calm: "calm", mysterious: "mysterious", cheerful: "cheerful" },
} as const;

/** 画面设定句：选了才写，只写选了的项。 */
export function settingLine(setting: PromptSetting): string | null {
  const words = [
    setting.time_of_day === null ? null : SETTING_WORDS.time_of_day[setting.time_of_day],
    setting.season === null ? null : SETTING_WORDS.season[setting.season],
    setting.mood === null ? null : `${SETTING_WORDS.mood[setting.mood]} mood`,
  ].filter((w) => w !== null);
  return words.length === 0 ? null : `Setting: ${words.join(", ")}.`;
}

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

/** 花纹背景用几种色：色数少时花纹也少，免得角色分不到颜色。 */
const patternHues = (colors: number): string =>
  colors <= 6 ? "one or two" : colors <= 10 ? "two or three" : "three to five";

/** 拼最终提示词（确定性）。透明留空：单主体、透明背景（生图请求同时要 `background: transparent`）；否则铺满。 */
export function assemblePrompt(
  size: ArtSize,
  colors: number,
  subjectEn: string,
  setting: PromptSetting,
  bans: readonly string[],
): string {
  const { width, height } = size;
  const subject = size.composition === "SUBJECT";
  const palette = PROMPT_PALETTE.map((c) => `${c.name} ${c.hex}`).join(", ");
  const setting_ = settingLine(setting);
  const blocks = `about ${Math.ceil(width / 2)}x${Math.ceil(height / 2)} blocks across the whole canvas`;
  const frame = subject
    ? [
        `Pixel-art style flat icon of a single simple subject for a ${width}x${height} bead grid,`,
        `drawn in large blocks (${blocks}), centered,`,
        "the subject filling about 70% of the canvas with an empty margin on all sides,",
        "on a fully transparent background: no background color, no shadow, no ground, no frame.",
      ]
    : [
        `Pixel-art style flat picture of one cute character for a ${width}x${height} bead grid, filling the entire canvas edge to edge,`,
        `drawn in large blocks (${blocks}), no empty space, no border.`,
        `The character is huge, filling about 70-80% of the canvas, with a bold, distinctive silhouette that reads at a glance at ${width}x${height} beads;`,
        "the background behind it is a bold repeating pattern of big simple motifs (flowers, stars, hearts, polka dots, checks or stripes)",
        `in ${patternHues(colors)} hues that differ from the character's, each motif at least 4x4 blocks; no other scenery, no extra characters.`,
      ];
  // 颜色句在画面描述之前：描述是模型写的，可能含「3 colors」之类，不能抢先成为第一处「N colors」。
  return [
    ...frame,
    `Use exactly ${colors} distinct colors ${subject ? "for the subject (the background stays transparent)" : "in total"}, all flat, chosen from this palette: ${palette}.`,
    subject
      ? `Subject, drawn alone without any prop, place or action: ${subjectEn.trim()}.`
      : `Picture: ${subjectEn.trim()}.`,
    ...(setting_ === null ? [] : [setting_]),
    subject
      ? "Bold, clearly separated flat color blocks, at least 3x3 blocks each, a thick dark outline, a simple face,"
      : "Big flat color blocks, at least 2x2 blocks each, a thick dark outline around the character and its prop so it stands out from the pattern, a simple face,",
    `${["no dithering, no single-block noise, no gradients, no soft shading", ...bans.map((b) => `no ${b}`)].join(", ")}.`,
  ].join("\n");
}
