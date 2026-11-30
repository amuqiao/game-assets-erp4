// 排布策略（R33，B2-0007 §2）：「合并后网格 + 车队 + 列数 + 种子 → 各列车 + 获胜见证」，纯函数、确定。策略只负责
// 「最易起点」；加难 O1–O4 与机制放置所有策略共用。
import type { Grid } from "../features/index.ts";
import type { SplitMix64 } from "../random.ts";
import type { CarSpec } from "../rules/board.ts";

export interface LayoutInput {
  /** 已合并到 N 的网格。 */
  readonly grid: Grid;
  /** 按 Smax 拆出的车队（B2-0007 §1）。 */
  readonly fleet: readonly CarSpec[];
  /** 预设尺寸固定的列数（R22）。 */
  readonly columns: number;
  /** 车位数，固定 5。 */
  readonly docks: 5;
  /** 子流 `cand:<i>:start:<j>:layout`（S5）。 */
  readonly rng: SplitMix64;
}

export type LayoutResult = { readonly columns: CarSpec[][]; readonly witness: number[] } | { readonly fail: string };

export interface LayoutStrategy {
  readonly key: string;
  /** 中文名（报告用）。 */
  readonly title: string;
  build(input: LayoutInput): LayoutResult;
}
