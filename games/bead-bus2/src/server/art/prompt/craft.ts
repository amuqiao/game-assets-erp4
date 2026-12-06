// 画风工艺（B2-0005 §3.5，R65；ADR-0027 §9）：同一份画面内容按不同画法各买一张原图。工艺只交「画法句」与（铺满时可选的）
// 背景句，不改画面内容与事实句（构图、颜色数、格子换算的最小形状）；改写即该工艺版本 +1。按工艺分组比较放在跨批次的调优里
// （§3.10），单个 Job 里只按画面规格竞争。适用的构图写在 meta，受理时据此校验。
import { defineRegistry, registryContract, z } from "@erp4/sdk";

export const PROMPT_CRAFT_KIND = "prompt_craft";

const Composition = z.enum(["SCENE", "SUBJECT"]);

export const PromptCraftContract = registryContract({
  kind: PROMPT_CRAFT_KIND,
  meta: z.strictObject({ compositions: z.array(Composition).min(1).readonly() }),
  input: z.strictObject({
    composition: Composition,
    /** 约 1 格描边换算成的画宽百分比。 */
    line: z.string().min(1),
    /** 写画面给的背景原文；铺满才有意义。 */
    scene_en: z.string().nullable(),
  }),
  output: z.strictObject({
    style: z.string().min(1),
    /** 铺满时的背景句；null 用通用写法。 */
    background: z.string().min(1).nullable(),
  }),
  invariants: (input, output) =>
    input.composition === "SUBJECT" && output.background !== null ? ["a transparent picture has no background"] : [],
  examples: [
    { composition: "SCENE", line: "2.6%", scene_en: "a sunny meadow with hills" },
    { composition: "SCENE", line: "2.6%", scene_en: null },
  ],
});

export type PromptCraft = ReturnType<typeof PromptCraftContract.define>;

const sentence = (text: string) => text.trim().replace(/\.+$/, "");

const boldStyle = (line: string) =>
  `Bold dark outlines about ${line} of the picture width thick, bright saturated flat colors, each part one color with at most one darker shade.`;

const shadedStyle = (line: string) =>
  `Bold dark outlines about ${line} of the picture width thick. Light comes from the top left: every big part uses two or three flat tones of its own hue, a lighter lit side and a darker shadow side, each tone a large clean block, no gradients; a few small clustered highlights are fine.`;

/** 闭合线稿（R67）：一种深色、连续不断的线把每个部件各自围住——切格后部件成闭合的格，画面锁（B2-0006 §8.10）。 */
const outlinedStyle = (line: string) =>
  `Thick continuous dark outlines about ${line} of the picture width, all in the same one dark color, like a coloring-book page filled with flat colors: every part of the subject (head, body, each limb, each eye, each pattern patch) is fully enclosed by its own closed outline with no gaps or breaks, and neighbouring parts are separated by that outline too. Light comes from the top left: every big part uses two flat tones of its own hue, a lighter lit side and a darker shadow side, no gradients.`;

const scenicBackground = (sceneEn: string | null) =>
  sceneEn === null
    ? "Background: several big simple shapes of clearly different colors filling the whole background, with no single large plain area."
    : `Background: ${sentence(sceneEn)}, split into several big simple shapes of clearly different colors that fill the whole background, with no single large plain area.`;

const ANY = { compositions: ["SCENE", "SUBJECT"] } as const;
const FILLED = { compositions: ["SCENE"] } as const;

const bold = PromptCraftContract.define({ key: "bold", version: 1, title: "粗线平涂", meta: ANY }, ({ line }) => ({
  style: boldStyle(line),
  background: null,
}));

const shaded = PromptCraftContract.define({ key: "shaded", version: 1, title: "两级明暗", meta: ANY }, ({ line }) => ({
  style: shadedStyle(line),
  background: null,
}));

const scenic = PromptCraftContract.define(
  { key: "scenic", version: 1, title: "分块背景", meta: FILLED },
  ({ line, scene_en }) => ({ style: boldStyle(line), background: scenicBackground(scene_en) }),
);

const scenicShaded = PromptCraftContract.define(
  { key: "scenic_shaded", version: 1, title: "分块背景 + 两级明暗", meta: FILLED },
  ({ line, scene_en }) => ({ style: shadedStyle(line), background: scenicBackground(scene_en) }),
);

const scenicOutlined = PromptCraftContract.define(
  { key: "scenic_outlined", version: 1, title: "分块背景 + 闭合线稿", meta: FILLED },
  ({ line, scene_en }) => ({ style: outlinedStyle(line), background: scenicBackground(scene_en) }),
);

export const PROMPT_CRAFTS = defineRegistry({
  title: "画风工艺",
  contract: PromptCraftContract,
  entries: [bold, shaded, scenic, scenicShaded, scenicOutlined],
});

/**
 * 默认列表（按批次评估排序，§3.10）：R65 第 1 批（38×52 五张 × 三种画法）加工后的最佳损失，分块背景 4/5 张最好、两级明暗
 * 命中唯一一张、粗线平涂 5/5 张最差，差在主体大片单色与背景整片单色；于是铺满默认改为「分块背景 + 两级明暗」→ 分块
 * 背景 → 两级明暗，留空为两级明暗 → 粗线平涂（粗线平涂仍可点名作对照）。
 */
export const DEFAULT_PROMPT_CRAFTS = {
  SCENE: ["scenic_shaded", "scenic", "shaded"],
  SUBJECT: ["shaded", "bold"],
} as const satisfies Record<"SCENE" | "SUBJECT", readonly string[]>;

/** 本次各张原图用的工艺：给了列表就用列表前 `candidates` 个，否则用默认列表；合法性在受理时已校验。 */
export function promptCraftsFor(
  composition: "SCENE" | "SUBJECT",
  candidates: number,
  list: readonly string[] | undefined,
): PromptCraft[] {
  const keys = list ?? DEFAULT_PROMPT_CRAFTS[composition];
  if (candidates > keys.length) throw new RangeError(`${candidates} candidates but only ${keys.length} crafts`);
  return keys.slice(0, candidates).map((key) => PROMPT_CRAFTS.get(key));
}

/** 受理时的校验原因（名是否登记由参数 schema 的枚举管）；合法返回 null。 */
export function promptCraftsProblem(
  composition: "SCENE" | "SUBJECT",
  candidates: number,
  list: readonly string[] | undefined,
): string | null {
  const keys = list ?? DEFAULT_PROMPT_CRAFTS[composition];
  if (new Set(keys).size !== keys.length) return "画风工艺不能重复（同一种画法买两张只是赌随机性）";
  if (candidates > keys.length) return `生图张数 ${candidates} 多于画风工艺数 ${keys.length}：每张原图要一种不同的画法`;
  const misfit = keys.filter((k) => !PROMPT_CRAFTS.get(k).meta.compositions.includes(composition));
  if (misfit.length > 0) return `透明留空没有背景，不能用画风工艺：${misfit.join("、")}`;
  return null;
}
