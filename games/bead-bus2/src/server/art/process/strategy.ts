// 加工策略的形状（B2-0005 §4.3）：单独成文件，策略实现与登记表都引用它，互不成环。
import type { SplitMix64 } from "../../../shared/random.ts";
import type { Grid } from "../image.ts";
import type { ArtSize } from "../sizes.ts";

/** 一个策略对一张网格的结果：新网格、改了几格、一句说明（进报告）；做不了时原样返回、改动 0。 */
export interface ProcessOutcome {
  readonly grid: Grid;
  readonly changed: number;
  readonly note: string;
}

/**
 * 回环的落点（R65）：画面损失里差得最多的一段可选色对应的格（按静态剥层的进度分段，铺满的画就是几行）。给了落点的
 * 策略只改落点里的格（回环核对，改到外面即缺陷），挑目标时也按落点里的格数排。
 */
export interface ProcessFocus {
  /** 第几段（0 起，开局在前）。 */
  readonly band: number;
  /** 每格是否在落点里（按格编号）。 */
  readonly cells: Uint8Array;
}

export interface ProcessStrategy {
  readonly key: string;
  readonly version: number;
  readonly title: string;
  /** 是否用随机数（用的话方案按种子出多个变体）。 */
  readonly variable: boolean;
  /** 是否认落点（不认的策略回环只在不给落点时试）。 */
  readonly focusable: boolean;
  apply(grid: Grid, size: ArtSize, rng: SplitMix64, focus?: ProcessFocus): ProcessOutcome;
}

/** 落点里有几格属于这些格。 */
export const inFocus = (cells: readonly number[], focus: ProcessFocus | undefined): number[] =>
  focus === undefined ? [...cells] : cells.filter((p) => focus.cells[p] === 1);
