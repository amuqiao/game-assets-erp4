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

export interface ProcessStrategy {
  readonly key: string;
  readonly version: number;
  readonly title: string;
  /** 是否用随机数（用的话方案按种子出多个变体）。 */
  readonly variable: boolean;
  apply(grid: Grid, size: ArtSize, rng: SplitMix64): ProcessOutcome;
}
