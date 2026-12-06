// 提示词策略（B2-0005 §3.5，R65）：同一份画面内容按不同画法各买一张原图。策略只换「画法句」（铺满时也可改背景句），
// 不改画面内容与事实句（构图、颜色数、格子换算的最小形状）；改写即该策略版本 +1。按策略分组比较放在跨批次的调优里
// （§3.10），单个 Job 里只按画面规格竞争。
import { defineRegistry } from "@erp4/sdk";

export interface PromptStrategy {
  readonly key: string;
  readonly version: number;
  readonly title: string;
  /** 只用于铺满（改的是背景句）。 */
  readonly sceneOnly: boolean;
  /** 画法句；`line` 是约 1 格描边换算成的画宽百分比。 */
  style(line: string): string;
  /** 铺满时的背景句；不给用通用写法。 */
  background?(sceneEn: string | null): string;
}

const sentence = (text: string) => text.trim().replace(/\.+$/, "");

const boldStyle = (line: string) =>
  `Bold dark outlines about ${line} of the picture width thick, bright saturated flat colors, each part one color with at most one darker shade.`;

const bold: PromptStrategy = {
  key: "bold",
  version: 1,
  title: "粗线平涂",
  sceneOnly: false,
  style: boldStyle,
};

const shadedStyle = (line: string) =>
  `Bold dark outlines about ${line} of the picture width thick. Light comes from the top left: every big part uses two or three flat tones of its own hue, a lighter lit side and a darker shadow side, each tone a large clean block, no gradients; a few small clustered highlights are fine.`;

const shaded: PromptStrategy = {
  key: "shaded",
  version: 1,
  title: "两级明暗",
  sceneOnly: false,
  style: shadedStyle,
};

const scenicBackground = (sceneEn: string | null) =>
  sceneEn === null
    ? "Background: several big simple shapes of clearly different colors filling the whole background, with no single large plain area."
    : `Background: ${sentence(sceneEn)}, split into several big simple shapes of clearly different colors that fill the whole background, with no single large plain area.`;

const scenic: PromptStrategy = {
  key: "scenic",
  version: 1,
  title: "分块背景",
  sceneOnly: true,
  style: boldStyle,
  background: scenicBackground,
};

const scenicShaded: PromptStrategy = {
  key: "scenic_shaded",
  version: 1,
  title: "分块背景 + 两级明暗",
  sceneOnly: true,
  style: shadedStyle,
  background: scenicBackground,
};

export const PROMPT_STRATEGIES = defineRegistry({
  kind: "prompt_strategy",
  title: "提示词策略",
  entries: [bold, shaded, scenic, scenicShaded],
});

/**
 * 默认列表（按批次评估排序，§3.10）：R65 第 1 批（38×52 五张 × 三种画法）加工后的最佳损失，分块背景 4/5 张最好、两级明暗
 * 命中唯一一张、粗线平涂 5/5 张最差，差在主体大片单色与背景整片单色；于是铺满默认改为「分块背景 + 两级明暗」→ 分块
 * 背景 → 两级明暗，留空为两级明暗 → 粗线平涂（粗线平涂仍可点名作对照）。
 */
export const DEFAULT_PROMPT_STRATEGIES = {
  SCENE: ["scenic_shaded", "scenic", "shaded"],
  SUBJECT: ["shaded", "bold"],
} as const satisfies Record<"SCENE" | "SUBJECT", readonly string[]>;

/** 本次各张原图用的策略：给了列表就用列表前 `candidates` 个，否则用默认列表；合法性在受理时已校验。 */
export function promptStrategiesFor(
  composition: "SCENE" | "SUBJECT",
  candidates: number,
  list: readonly string[] | undefined,
): PromptStrategy[] {
  const keys = list ?? DEFAULT_PROMPT_STRATEGIES[composition];
  if (candidates > keys.length) throw new RangeError(`${candidates} candidates but only ${keys.length} strategies`);
  return keys.slice(0, candidates).map((key) => PROMPT_STRATEGIES.get(key));
}

/** 受理时的校验原因（名是否登记由参数 schema 的枚举管）；合法返回 null。 */
export function promptStrategiesProblem(
  composition: "SCENE" | "SUBJECT",
  candidates: number,
  list: readonly string[] | undefined,
): string | null {
  const keys = list ?? DEFAULT_PROMPT_STRATEGIES[composition];
  if (new Set(keys).size !== keys.length) return "提示词策略不能重复（同一种画法买两张只是赌随机性）";
  if (candidates > keys.length)
    return `生图张数 ${candidates} 多于提示词策略数 ${keys.length}：每张原图要一种不同的画法`;
  const sceneOnly = keys.filter((k) => composition === "SUBJECT" && PROMPT_STRATEGIES.get(k).sceneOnly);
  if (sceneOnly.length > 0) return `透明留空没有背景，不能用提示词策略：${sceneOnly.join("、")}`;
  return null;
}
