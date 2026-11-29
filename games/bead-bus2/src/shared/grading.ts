// 读数对档位（B2-0008 §3、B2-0006 §2）：三个判档指标离该档区间差多少、差在哪条。搜索按距离爬，出关报告列出差的条。
import type { Readings } from "./solver/readings.ts";
import type { Bound, Tier } from "./tiers.ts";

export type Metric = "pGreedy" | "pRand" | "critical";

/** 一条不满足的指标：值、区间、偏易还是偏难。 */
export interface TierMiss {
  readonly metric: Metric;
  readonly value: number;
  readonly bound: Bound;
  readonly direction: "easy" | "hard";
}

/** critical 的一步折合多少概率差：一个关键决策约等于胜率差 0.125（与调研原型的权重同比例）。 */
export const CRITICAL_SCALE = 8;

const gap = (value: number, bound: Bound): number =>
  bound.min !== undefined && value < bound.min
    ? bound.min - value
    : bound.max !== undefined && value > bound.max
      ? value - bound.max
      : 0;

/** 离档位区间的归一距离：胜率差直接相加，critical 差除以 `CRITICAL_SCALE`；0 即命中三个区间。 */
export function tierDistance(readings: Readings, tier: Tier): number {
  return (
    gap(readings.pGreedy, tier.pGreedy) +
    gap(readings.pRand, tier.pRand) +
    gap(readings.critical, tier.critical) / CRITICAL_SCALE
  );
}

/** 不满足的指标（胜率高、关键决策少为偏易）。 */
export function tierMisses(readings: Readings, tier: Tier): TierMiss[] {
  const misses: TierMiss[] = [];
  const check = (metric: Metric, value: number, bound: Bound, highIsEasy: boolean): void => {
    if (gap(value, bound) === 0) return;
    const high = bound.max !== undefined && value > bound.max;
    misses.push({ metric, value, bound, direction: high === highIsEasy ? "easy" : "hard" });
  };
  check("pGreedy", readings.pGreedy, tier.pGreedy, true);
  check("pRand", readings.pRand, tier.pRand, true);
  check("critical", readings.critical, tier.critical, false);
  return misses;
}

/** 胜率指标的取值范围：单边区间用它补齐另一端。 */
const PROBABILITY: Required<Bound> = { min: 0, max: 1 };

/**
 * 离档位区间中心的归一距离（B2-0006 §2 ③ 挑选的第二键，实现修订 3C）：每个指标 |值 − 中心| ÷ 半宽，三项相加。
 * 胜率的单边区间用 [0, 1] 补齐另一端；critical 只有下界时没有中心（越过下界都一样好），该项记 0；
 * 区间退化为一点（半宽 0）时该项记 0（命中即恰好等于它）。只用来在命中的候选之间排先后，不判命中。
 */
export function centerDistance(readings: Readings, tier: Tier): number {
  const term = (value: number, bound: Bound, closed: Bound): number => {
    const min = bound.min ?? closed.min;
    const max = bound.max ?? closed.max;
    if (min === undefined || max === undefined) return 0;
    const half = (max - min) / 2;
    return half === 0 ? 0 : Math.abs(value - (min + max) / 2) / half;
  };
  return (
    term(readings.pGreedy, tier.pGreedy, PROBABILITY) +
    term(readings.pRand, tier.pRand, PROBABILITY) +
    term(readings.critical, tier.critical, {})
  );
}
