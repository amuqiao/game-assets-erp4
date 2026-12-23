// 排布（R33，B2-0007 §2）：以动态剥层排序得到发车顺序 S，S 的第 i 辆进 (i + offset) mod K 列，offset 由种子取。各列
// 都是 S 的子序列，所以 S 始终是获胜见证（必有解），且 S 第 i 步的车在队首、锁得到珠子（base_blind = 0）。第 j ≥ 1 个
// 起点（`perturb`）的 S 带种子扰动（`peelOrder` 的 seeded）：起点真正变化，不只是列的轮换。排布只有这一种做法，是骨架
// 代码（版本随骨架版本，ADR-0027 §10）；出现第二种做法时再升级为登记表。

import type { SplitMix64 } from "../core/random.ts";
import { distribute, peelOrder } from "./peel-order.ts";
import type { LayoutInput, LayoutResult } from "./types.ts";

export function peelRoundRobin(input: LayoutInput, rng: SplitMix64): LayoutResult {
  const peeled = peelOrder(input.grid, input.fleet, input.docks, input.perturb ? rng : undefined);
  if ("fail" in peeled) return peeled;
  const k = input.columns;
  const offset = rng.below(k);
  return distribute(
    peeled.order,
    peeled.order.map((_, i) => (i + offset) % k),
    k,
  );
}
