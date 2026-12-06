// 加工（B2-0005 §4.3，R64、R65）：切格合并之后、准入之前，对网格做可替换的加工。策略是登记的纯函数
// （Grid → Grid，只用调色板色，颜色数不超尺寸上限）；方案是策略的有序串（空串 = 不加工的对照），是链路的固定段；
// 回环段从回环策略表 `LOOP_STRATEGIES` 里按画面读数追加（`pipeline.ts`）。有随机性的策略（`variable`）按种子出变体：
// 同一方案换种子得到不同的切分或配色，凭种子可复现；全是确定策略的方案只出 1 个。策略、方案都按名登记（ADR-0027 §9
// 的登记表），改算法或参数即版本 +1；方案的步骤经 `refs` 引用策略表，装配时检查。
import { defineRegistry, z } from "@erp4/sdk";
import { SplitMix64 } from "../../../shared/random.ts";
import type { Grid } from "../image.ts";
import type { ArtSize } from "../sizes.ts";
import { closeLines } from "./close-lines.ts";
import { frameBorder } from "./frame-border.ts";
import { groundBand } from "./ground-band.ts";
import { recolorComponents } from "./recolor-components.ts";
import { scatterPatches } from "./scatter-patches.ts";
import { shadeRegions } from "./shade-regions.ts";
import { splitLarge } from "./split-large.ts";
import type { ProcessStrategy } from "./strategy.ts";
import { stripePattern } from "./stripe-pattern.ts";

export type { ProcessFocus, ProcessOutcome, ProcessStrategy } from "./strategy.ts";

export const PROCESS_STRATEGIES = defineRegistry({
  kind: "process_strategy",
  title: "加工策略",
  entries: [
    closeLines,
    splitLarge,
    shadeRegions,
    groundBand,
    scatterPatches,
    frameBorder,
    stripePattern,
    recolorComponents,
  ] as ProcessStrategy[],
});

/**
 * 回环策略表（R65）：回环每一步都把它们各试一遍（不给落点），认落点的再对差得最多的一段试一遍；备用的分块换色不进。
 */
export const LOOP_STRATEGIES: readonly ProcessStrategy[] = [
  closeLines,
  splitLarge,
  shadeRegions,
  groundBand,
  scatterPatches,
  frameBorder,
  stripePattern,
];

/** 方案：策略按顺序串起来。 */
export interface ProcessPlan {
  readonly key: string;
  readonly version: number;
  readonly title: string;
  readonly steps: readonly string[];
}

export const PROCESS_PLANS = defineRegistry<ProcessPlan>({
  kind: "process_plan",
  title: "加工方案",
  meta: z.object({ steps: z.array(z.string()) }),
  refs: { steps: "process_strategy" },
  entries: [
    { key: "base", version: 1, title: "无固定步骤", steps: [] },
    { key: "lines", version: 1, title: "补线", steps: ["close_lines"] },
    { key: "split", version: 1, title: "补线 → 拆块", steps: ["close_lines", "split_large"] },
    { key: "shade", version: 1, title: "补线 → 明暗", steps: ["close_lines", "shade_regions"] },
    { key: "recolor", version: 1, title: "补线 → 分块换色", steps: ["close_lines", "recolor_components"] },
    {
      key: "split_recolor",
      version: 1,
      title: "补线 → 拆块 → 分块换色",
      steps: ["close_lines", "split_large", "recolor_components"],
    },
  ],
});

/** 默认方案（R65）：无固定步骤、补线、补线 → 拆块、补线 → 明暗；分块换色两条备用，可点名。 */
export const DEFAULT_PROCESS_PLANS: readonly string[] = ["base", "lines", "split", "shade"];
for (const key of DEFAULT_PROCESS_PLANS) PROCESS_PLANS.get(key);

/** 每条有随机性的方案默认出几个变体。 */
export const PROCESS_VARIANTS = { min: 1, max: 8, default: 2 } as const;
/** 回环步数（R65）：0 = 关闭回环。 */
export const LOOP_STEPS = { min: 0, max: 6, default: 3 } as const;
/** 回环里随机策略每步试几个种子（确定策略试 1 次）；认落点的策略对落点另试同样次数。 */
export const LOOP_TRIES = 2;
/** 回环粗筛的局数（R65）：每步先用这么多局的画面读数把全部尝试排一遍，入围的再按默认局数量（量画面是回环的主要开销）。 */
export const LOOP_SCREEN_GAMES = 8;
/** 回环每步入围几个（粗筛后按默认局数量的个数）。 */
export const LOOP_CANDIDATES = { min: 1, max: 8, default: 4 } as const;
/** 回环每步保留几个状态（束宽）；链路最后交出的候选数也是它。 */
export const LOOP_KEEP = { min: 1, max: 4, default: 2 } as const;
/** 回环接受一步所需的最小损失下降（未取整损失）。 */
export const LOOP_MIN_DELTA = 0.01;

/** 方案有随机性才出多个变体。 */
export const planVariable = (planKey: string): boolean =>
  PROCESS_PLANS.get(planKey).steps.some((key) => PROCESS_STRATEGIES.get(key).variable);

/** 方案里一步的记录。 */
export interface ProcessStep {
  readonly key: string;
  readonly version: number;
  readonly changed: number;
  readonly note: string;
  /** 来自方案（固定段）还是回环（R65）。 */
  readonly source: "PLAN" | "LOOP";
  /** 回环步的种子（十进制；确定策略为 null）与步后画面损失（两位小数）；方案步不逐步量，为 null。 */
  readonly seed: string | null;
  readonly loss: number | null;
}

/** 回环一步一次尝试的种子：由「链路种子、步号、策略、第几次尝试」推出。 */
export function loopSeed(chain: bigint, step: number, strategy: string, attempt: number): bigint {
  return variantSeed(Number(chain % 0xffffffffn), step, strategy, attempt);
}

/** 变体的种子：由「任务种子、第几张图、方案、第几个变体」推出（FNV-1a 64 散列后做 SplitMix64 的种子），可复现。 */
export function variantSeed(seed: number, image: number, plan: string, variant: number): bigint {
  let h = 0xcbf29ce484222325n;
  for (const ch of `${seed}:${image}:${plan}:${variant}`) {
    h ^= BigInt(ch.codePointAt(0) as number);
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return h;
}

/** 按方案依次加工；返回最终网格与每步记录（`onStep` 可观察每步后的网格）。策略改了网格尺寸即缺陷。 */
export function runPlan(
  planKey: string,
  grid: Grid,
  size: ArtSize,
  seed: bigint,
  onStep?: (step: ProcessStep, grid: Grid) => void,
): { readonly grid: Grid; readonly steps: ProcessStep[] } {
  const plan = PROCESS_PLANS.get(planKey);
  const rng = new SplitMix64(seed);
  let current = grid;
  const steps: ProcessStep[] = [];
  for (const key of plan.steps) {
    const strategy = PROCESS_STRATEGIES.get(key);
    const outcome = strategy.apply(current, size, rng);
    if (outcome.grid.width !== grid.width || outcome.grid.height !== grid.height)
      throw new Error(`process strategy ${key} changed the grid size`);
    steps.push({
      key,
      version: strategy.version,
      changed: outcome.changed,
      note: outcome.note,
      source: "PLAN",
      seed: null,
      loss: null,
    });
    current = outcome.grid;
    onStep?.(steps[steps.length - 1] as ProcessStep, current);
  }
  return { grid: current, steps };
}

export { closeLines } from "./close-lines.ts";
export { FRAME, frameBorder } from "./frame-border.ts";
export { GROUND, groundBand } from "./ground-band.ts";
export { RECOLOR, recolorComponents } from "./recolor-components.ts";
export { BACKGROUND_BORDER, isBackground, keyDistance, labelRegions, lightness, sameFamily } from "./regions.ts";
export { PATCH, scatterPatches } from "./scatter-patches.ts";
export { SHADE, shadeRegions } from "./shade-regions.ts";
export { SPLIT, splitLarge } from "./split-large.ts";
export { STRIPE, stripePattern } from "./stripe-pattern.ts";
