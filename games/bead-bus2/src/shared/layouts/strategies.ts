// 首版三个排布策略（R33，B2-0007 §2 表）。三者都以动态剥层排序得到 S，再把 S 拆进各列；各列都是 S 的子序列，所以
// S 始终是获胜见证（必有解），且 S 第 i 步的车在队首、锁得到珠子（base_blind = 0）。第 j ≥ 1 个起点（`perturb`）的
// S 带种子扰动（`peelOrder` 的 seeded），三个策略都是：起点真正变化，不只是列的轮换。
//   peel_round_robin  S 的第 i 辆进 (i + offset) mod K 列，offset 由种子取（缺省策略，最稳）。
//   peel_cluster      同色车进该色首车所在列；新颜色的首车进当前最短列（同长按种子）；拆完仍有空列时，把最长列的最后
//                     一辆依次挪进空列（列内次序不变，S 仍是见证；实现补充：颜色数少于列数时保证各列非空）。
//   peel_seeded       S 带种子扰动（`peelOrder` 的 seeded）；前 K 辆各进一列（列的顺序按种子），其余每辆随机进一列。

import type { SplitMix64 } from "../random.ts";
import type { CarSpec } from "../rules/board.ts";
import { distribute, peelOrder } from "./peel-order.ts";
import type { LayoutContext, LayoutInput, LayoutResult, LayoutStrategy } from "./types.ts";

export const peelRoundRobin: LayoutStrategy = {
  key: "peel_round_robin",
  version: 1,
  title: "剥层轮流分列",
  apply(input: LayoutInput, { rng }: LayoutContext): LayoutResult {
    const peeled = peelOrder(input.grid, input.fleet, input.docks, input.perturb ? rng : undefined);
    if ("fail" in peeled) return peeled;
    const k = input.columns;
    const offset = rng.below(k);
    return distribute(
      peeled.order,
      peeled.order.map((_, i) => (i + offset) % k),
      k,
    );
  },
};

export const peelCluster: LayoutStrategy = {
  key: "peel_cluster",
  version: 1,
  title: "同色集中分列",
  apply(input: LayoutInput, { rng }: LayoutContext): LayoutResult {
    const peeled = peelOrder(input.grid, input.fleet, input.docks, input.perturb ? rng : undefined);
    if ("fail" in peeled) return peeled;
    const k = input.columns;
    const lengths = Array.from({ length: k }, () => 0);
    const home = new Map<string, number>();
    const assignment = peeled.order.map((car) => {
      let col = home.get(car.color);
      if (col === undefined) {
        col = shortest(lengths, rng);
        home.set(car.color, col);
      }
      lengths[col] = (lengths[col] as number) + 1;
      return col;
    });
    fillEmpty(assignment, k);
    return distribute(peeled.order, assignment, k);
  },
};

export const peelSeeded: LayoutStrategy = {
  key: "peel_seeded",
  version: 1,
  title: "剥层带种子扰动",
  apply(input: LayoutInput, { rng }: LayoutContext): LayoutResult {
    const peeled = peelOrder(input.grid, input.fleet, input.docks, rng);
    if ("fail" in peeled) return peeled;
    const k = input.columns;
    const first = shuffled(k, rng);
    const assignment = peeled.order.map((_: CarSpec, i) => (i < k ? (first[i] as number) : rng.below(k)));
    return distribute(peeled.order, assignment, k);
  },
};

/** 当前最短列（同长按种子挑）。 */
function shortest(lengths: readonly number[], rng: SplitMix64): number {
  const min = Math.min(...lengths);
  const ties = lengths.flatMap((len, col) => (len === min ? [col] : []));
  return ties.length === 1 ? (ties[0] as number) : (ties[rng.below(ties.length)] as number);
}

/** 0..k−1 的种子洗牌（Fisher–Yates）。 */
function shuffled(k: number, rng: SplitMix64): number[] {
  const q = Array.from({ length: k }, (_, i) => i);
  for (let i = k - 1; i >= 1; i--) {
    const j = rng.below(i + 1);
    [q[i], q[j]] = [q[j] as number, q[i] as number];
  }
  return q;
}

/** 有空列时，把最长列（同长取号小）在 S 里最后的一辆挪进空列；车数 < 列数时留空，由后置条件拒绝。 */
function fillEmpty(assignment: number[], k: number): void {
  for (;;) {
    const lengths = Array.from({ length: k }, () => 0);
    for (const col of assignment) lengths[col] = (lengths[col] as number) + 1;
    const empty = lengths.indexOf(0);
    if (empty < 0) return;
    const max = Math.max(...lengths);
    if (max <= 1) return;
    const from = lengths.indexOf(max);
    const last = assignment.lastIndexOf(from);
    assignment[last] = empty;
  }
}
