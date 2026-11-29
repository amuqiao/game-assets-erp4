// 可行车数（B2-0006 §2 ① 第 2 步、B2-0005 §4「可派生」）：每色珠子数 b、座位硬区间 [lo, hi]、车数区间
// [Tmin, Tmax]。一色能拆成 k 辆座位都在 [lo, hi] 内的车，当且仅当 ⌈b/hi⌉ ≤ k ≤ ⌊b/lo⌋；各色区间相加，
// 可行车数 T* = [max(Tmin, Σ⌈b/hi⌉), min(Tmax, Σ⌊b/lo⌋)]。只做整数组合计算，不搜索。
// 画作准入（2B）与出关步骤①（3C）都调这一个函数；给定 T 的车队怎么分在出关里做（B2-0006 §2 ① 第 3 步）。
import type { Span } from "./tiers.ts";

export interface CarsFeasibility {
  /** 可行车数区间；为 null 时不可派生。 */
  readonly cars: Span | null;
  /** 各色可拆的车数区间（与 `beads` 同序）；某色 `min > max` 即该色本身拆不开。 */
  readonly perColor: readonly Span[];
  /** Σ⌈b/hi⌉ 与 Σ⌊b/lo⌋。 */
  readonly total: Span;
}

/** `beads`：每色珠子数（都 ≥ 1）；`seats`：座位硬区间；`cars`：行的车数区间。 */
export function feasibleCars(beads: readonly number[], seats: Span, cars: Span): CarsFeasibility {
  if (!Number.isSafeInteger(seats.min) || seats.min < 1 || seats.max < seats.min)
    throw new RangeError(`seats ${seats.min}–${seats.max} is not a seat range`);
  for (const b of beads) if (!Number.isSafeInteger(b) || b < 1) throw new RangeError(`bead count ${b} is not ≥ 1`);
  const perColor = beads.map((b) => ({ min: Math.ceil(b / seats.max), max: Math.floor(b / seats.min) }));
  const total = {
    min: perColor.reduce((sum, s) => sum + s.min, 0),
    max: perColor.reduce((sum, s) => sum + s.max, 0),
  };
  const splittable = beads.length > 0 && perColor.every((s) => s.min <= s.max);
  const min = Math.max(cars.min, total.min);
  const max = Math.min(cars.max, total.max);
  return { cars: splittable && min <= max ? { min, max } : null, perColor, total };
}
