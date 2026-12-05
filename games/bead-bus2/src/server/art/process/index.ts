// 加工（B2-0005 §4.3，R64）：切格合并之后、准入之前，对网格按「方案」做可替换的加工。策略是登记的纯函数
// （Grid → Grid，只用调色板色，颜色数不超尺寸上限）；方案是策略的有序串（空串 = 不加工的对照）。有随机性的策略
// （`variable`）按种子出变体：同一方案换种子得到不同的切分或配色，凭种子可复现；全是确定策略的方案只出 1 个。
// 每张原图 × 每条方案 × 每个变体是一个候选，全部候选一起按画面规格挑。策略、方案都按名登记（B2-0010 §3 的登记表），
// 改算法或参数即版本 +1。
import { SplitMix64 } from "../../../shared/random.ts";
import { registry } from "../../../shared/registry.ts";
import type { Grid } from "../image.ts";
import type { ArtSize } from "../sizes.ts";
import { closeLines } from "./close-lines.ts";
import { recolorComponents } from "./recolor-components.ts";
import { splitLarge } from "./split-large.ts";

/** 一个策略对一张网格的结果：新网格、改了几格、一句说明（进报告）。 */
export interface ProcessOutcome {
  readonly grid: Grid;
  readonly changed: number;
  readonly note: string;
}

export interface ProcessStrategy {
  readonly key: string;
  readonly version: number;
  readonly title: string;
  /** 是否用随机数（用的话方案按种子出多个变体）。 */
  readonly variable: boolean;
  apply(grid: Grid, size: ArtSize, rng: SplitMix64): ProcessOutcome;
}

export const PROCESS_STRATEGIES = registry<ProcessStrategy>("process strategy", [
  closeLines,
  splitLarge,
  recolorComponents,
]);

/** 方案：策略按顺序串起来。 */
export interface ProcessPlan {
  readonly key: string;
  readonly version: number;
  readonly title: string;
  readonly steps: readonly string[];
}

export const PROCESS_PLANS = registry<ProcessPlan>("process plan", [
  { key: "base", version: 1, title: "不加工", steps: [] },
  { key: "lines", version: 1, title: "补线", steps: ["close_lines"] },
  { key: "split", version: 1, title: "补线 → 拆块", steps: ["close_lines", "split_large"] },
  { key: "recolor", version: 1, title: "补线 → 分块换色", steps: ["close_lines", "recolor_components"] },
  {
    key: "split_recolor",
    version: 1,
    title: "补线 → 拆块 → 分块换色",
    steps: ["close_lines", "split_large", "recolor_components"],
  },
]);

// 方案里的每一步都须是已登记的策略（装载即校验，写错名不等到运行才发现）。
for (const plan of PROCESS_PLANS.entries) for (const key of plan.steps) PROCESS_STRATEGIES.get(key);

/** 每条有随机性的方案默认出几个变体。 */
export const PROCESS_VARIANTS = { min: 1, max: 8, default: 4 } as const;

/** 方案有随机性才出多个变体。 */
export const planVariable = (planKey: string): boolean =>
  PROCESS_PLANS.get(planKey).steps.some((key) => PROCESS_STRATEGIES.get(key).variable);

/** 方案里一步的记录。 */
export interface ProcessStep {
  readonly key: string;
  readonly version: number;
  readonly changed: number;
  readonly note: string;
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

/** 按方案依次加工；返回最终网格与每步记录。策略改了网格尺寸即缺陷。 */
export function runPlan(
  planKey: string,
  grid: Grid,
  size: ArtSize,
  seed: bigint,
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
    steps.push({ key, version: strategy.version, changed: outcome.changed, note: outcome.note });
    current = outcome.grid;
  }
  return { grid: current, steps };
}

export { closeLines } from "./close-lines.ts";
export { RECOLOR, recolorComponents } from "./recolor-components.ts";
export { keyDistance, labelRegions, lightness } from "./regions.ts";
export { SPLIT, splitLarge } from "./split-large.ts";
