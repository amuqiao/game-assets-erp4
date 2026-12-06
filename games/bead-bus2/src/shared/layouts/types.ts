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
  /**
   * 第 j ≥ 1 个起点：剥层顺序 S 带种子扰动（与 `peel_seeded` 同一扰动）。第 0 个起点是该策略的标准最易起点；之后的
   * 起点若仍用同一个 S，`peel_round_robin` 只差列偏移、`peel_cluster` 只差同长列的挑法，读数等价、白换起点
   * （B2-0007 §2 起点）。
   */
  readonly perturb: boolean;
}

export type LayoutResult = { readonly columns: CarSpec[][]; readonly witness: number[] } | { readonly fail: string };

/** 排布的上下文：子流 `cand:<i>:start:<j>:layout`（S5）。 */
export interface LayoutContext {
  readonly rng: SplitMix64;
}

export interface LayoutStrategy {
  /** 登记名、版本与中文名（服务端登记表 `layout` 的项字段）。 */
  readonly key: string;
  readonly version: number;
  readonly title: string;
  apply(input: LayoutInput, ctx: LayoutContext): LayoutResult;
}

/** 骨架按名取出的排布（服务端策略表的项，经 `run` 调用、每次校验交付）。 */
export interface LayoutRunner {
  readonly key: string;
  run(input: LayoutInput, ctx: LayoutContext): LayoutResult;
}
