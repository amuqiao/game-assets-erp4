// 加工（B2-0005 §4.3，R64、R65）：切格合并之后、准入之前，对网格做可替换的加工。登记的是**加工工艺**（ADR-0027 §9）：
// 每个工艺自己写逻辑，交付最后保留的状态与回环记录；现行四个都是「固定段 + 回环」（`chainCraft`）。工艺调用的一小步是
// **工序**（`step.ts`，普通函数，不登记）。有随机工序在固定段里的工艺按种子出变体，凭种子可复现。改算法或参数即版本 +1。
// 骨架按 Job 参数 `crafts` 点名、逐个调用（`pipeline.ts`）；默认列表显式写出，新工艺先点名试用（ADR-0027 §10 ③）。
import { defineRegistry } from "@erp4/sdk";
import { ProcessCraftContract } from "./craft.ts";
import { base } from "./crafts/base.ts";
import { lineart } from "./crafts/lineart.ts";
import { lines } from "./crafts/lines.ts";
import { shade } from "./crafts/shade.ts";
import { split } from "./crafts/split.ts";

export type {
  ChainContext,
  ChainInput,
  ChainOutput,
  Judge,
  Judged,
  LoopFinalist,
  LoopRound,
  LoopSettings,
  LoopStop,
  ProcessStep,
} from "./chain.ts";
export {
  beamLoop,
  CHANGED_SHARE_MAX,
  fixedSteps,
  LOOP_MIN_DELTA,
  LOOP_SCREEN_GAMES,
  LOOP_TRIES,
  loopFocus,
  loopSeed,
  makeJudge,
  variantSeed,
} from "./chain.ts";
export { chainCraft, PROCESS_CRAFT_KIND, ProcessCraftContract } from "./craft.ts";
export { STANDARD_LOOP } from "./crafts/loop-steps.ts";
export type { ProcessFocus, ProcessOutcome, Step, StepContext, StepInput } from "./step.ts";
export { checkStep, gridProblems } from "./step.ts";

export const PROCESS_CRAFTS = defineRegistry({
  title: "加工工艺",
  contract: ProcessCraftContract,
  entries: [base, lines, split, shade, lineart],
});

/**
 * 默认加工工艺（R65）：无固定步骤、补线、补线 → 拆块、补线 → 明暗；参数 `crafts` 可改点。显式列出：新登记的工艺不自动进
 * 默认，先点名对比，赢了再加进这里（B2-0005 §4.5，ADR-0027 §10 ③）。
 */
export const DEFAULT_PROCESS_CRAFTS: readonly string[] = ["base", "lines", "split", "shade"];

/** 有随机工序的工艺默认出几个变体。 */
export const PROCESS_VARIANTS = { min: 1, max: 8, default: 2 } as const;
/** 回环步数（R65）：0 = 关闭回环。 */
export const LOOP_STEPS = { min: 0, max: 6, default: 3 } as const;
/** 回环每步入围几个（粗筛后按默认局数量的个数）。 */
export const LOOP_CANDIDATES = { min: 1, max: 8, default: 4 } as const;
/** 回环每步保留几个状态（束宽）；链路最后交出的候选数也是它。 */
export const LOOP_KEEP = { min: 1, max: 4, default: 2 } as const;

export { closeLines } from "./close-lines.ts";
export { FRAME, frameBorder } from "./frame-border.ts";
export { GROUND, groundBand } from "./ground-band.ts";
export { LINE, lineArt } from "./line-art.ts";
export { BACKGROUND_BORDER, isBackground, keyDistance, labelRegions, lightness, sameFamily } from "./regions.ts";
export { PATCH, scatterPatches } from "./scatter-patches.ts";
export { SHADE, shadeRegions } from "./shade-regions.ts";
export { SPLIT, splitLarge } from "./split-large.ts";
export { STRIPE, stripePattern } from "./stripe-pattern.ts";
