// 排布的输入与交付（R33，B2-0007 §2）：「合并后网格 + 车队 + 列数 + 种子 → 各列车 + 获胜见证」，纯函数、确定。排布只负责
// 「最易起点」；加难 O1–O4 与机制放置是骨架的其余部分。

import type { CarSpec } from "../core/rules/board.ts";
import type { Grid } from "../features/index.ts";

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
   * 第 j ≥ 1 个起点：剥层顺序 S 带种子扰动。第 0 个起点是标准最易起点；之后的起点若仍用同一个 S，只差列偏移，读数
   * 等价、白换起点（B2-0007 §2 起点）。
   */
  readonly perturb: boolean;
}

export type LayoutResult = { readonly columns: CarSpec[][]; readonly witness: number[] } | { readonly fail: string };
