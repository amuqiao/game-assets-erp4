// 参考分布（B2-0006 §9.1）：竞品 38×52 原图 19 张（仓库外的 `.data/pixel/palette`，一格一像素、映射到本游戏调色板）
// 经 `poolReference` 合并：每张先归一、再同权平均，六位小数。只存合并后的分布，不存竞品原网格。竞品只作参考，
// 换参考集即改这里的数据并让画面模型版本 +1。
import type { ReferenceDistribution } from "../../shared/features/index.ts";

export const RIVAL_REFERENCE: ReferenceDistribution = Object.freeze({
  patterns: {
    "0000": 0.36552,
    "0001": 0.062449,
    "0010": 0.058796,
    "0011": 0.149611,
    "0012": 0.018102,
    "0100": 0.058879,
    "0101": 0.093855,
    "0102": 0.01283,
    "0110": 0.014727,
    "0111": 0.062226,
    "0112": 0.037849,
    "0120": 0.031211,
    "0121": 0.013193,
    "0122": 0.017377,
    "0123": 0.003375,
  },
  areas: [0, 0.09943, 0.111602, 0.123429, 0.151848, 0.156297, 0.14242, 0.133577, 0.047491, 0.033907, 0, 0],
});

/** 竞品基准：竞品 38×52 原图 19 张每项基准读数（`benchmark.ts`）的 P10 / P50 / P90（线性插值分位数），三位小数。 */
export const RIVAL_BENCHMARK: Readonly<Record<string, readonly [number, number, number]>> = Object.freeze({
  colors: [10, 11, 14],
  color_entropy: [0.847, 0.907, 0.937],
  colorfulness: [105.8, 129.5, 140.96],
  choice_1: [3.4, 4.5, 6.692],
  choice_2: [5.002, 6.02, 7.922],
  choice_3: [5.636, 6.51, 7.988],
  choice_4: [4.95, 6.32, 7.832],
  choice_5: [3.12, 4.07, 4.656],
  row_colors: [4.542, 5.13, 6.074],
  narrow: [0.053, 0.071, 0.123],
  mean_region: [6.18, 7.9, 11],
  big_share: [0.095, 0.277, 0.468],
  top_region: [0.059, 0.098, 0.201],
  region_cv: [2.015, 2.717, 3.643],
  area_w1: [0.248, 0.47, 1.281],
  noise: [0.031, 0.047, 0.066],
  edge_density: [0.313, 0.379, 0.431],
  pattern_kl: [0.025, 0.041, 0.068],
  outline_coverage: [0.376, 0.431, 0.544],
  occluded_share: [0.86, 0.927, 0.954],
  locked: [0.212, 0.592, 0.758],
  lock_depth: [2, 2, 3],
  max_gate_share: [0.181, 0.58, 0.734],
});
