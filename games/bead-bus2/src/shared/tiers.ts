// 难度档（B2-0008 §1、§3，暂定值，收口后由用户试玩校准）：量的硬约束、等待上限与三个判档指标的区间。画作准入、
// 出关派生与关卡产品的默认档位阶梯读这同一张表，校准后只改这里。

/** 闭区间。 */
export interface Span {
  readonly min: number;
  readonly max: number;
}

/** 至少给出一端的区间（判档指标用）。 */
export interface Bound {
  readonly min?: number;
  readonly max?: number;
}

export type TierId = "intro" | "casual" | "challenge";

/** 一种列数下允许的车数（挑战档 4 列时车数 ≤ 30，B2-0008 §1）。 */
export interface TierShape {
  readonly columns: Span;
  readonly cars: Span;
}

export interface Tier {
  readonly id: TierId;
  readonly title: string;
  readonly colors: Span;
  /** 列数与车数的组合；车数、列数的总区间由它推出。 */
  readonly shapes: readonly TierShape[];
  /** 座位硬区间：派生时每辆车都在区间内。 */
  readonly seats: Span;
  readonly waitCapacity: number;
  /** 画作网格长边。 */
  readonly gridSide: Span;
  readonly pGreedy: Bound;
  readonly pRand: Bound;
  readonly critical: Bound;
}

export const TIERS: readonly Tier[] = [
  {
    id: "intro",
    title: "入门",
    colors: { min: 3, max: 4 },
    shapes: [{ columns: { min: 2, max: 2 }, cars: { min: 10, max: 16 } }],
    seats: { min: 4, max: 8 },
    waitCapacity: 4,
    gridSide: { min: 8, max: 14 },
    pGreedy: { min: 1, max: 1 },
    pRand: { min: 0.7 },
    critical: { min: 0, max: 0 },
  },
  {
    id: "casual",
    title: "休闲",
    colors: { min: 4, max: 6 },
    shapes: [{ columns: { min: 3, max: 3 }, cars: { min: 14, max: 24 } }],
    seats: { min: 6, max: 10 },
    waitCapacity: 3,
    gridSide: { min: 12, max: 18 },
    pGreedy: { min: 0.5 },
    pRand: { min: 0.15, max: 0.6 },
    critical: { min: 1, max: 3 },
  },
  {
    id: "challenge",
    title: "挑战",
    colors: { min: 5, max: 7 },
    shapes: [
      { columns: { min: 3, max: 3 }, cars: { min: 20, max: 35 } },
      { columns: { min: 4, max: 4 }, cars: { min: 20, max: 30 } },
    ],
    seats: { min: 8, max: 12 },
    waitCapacity: 2,
    gridSide: { min: 16, max: 24 },
    pGreedy: { max: 0.45 },
    pRand: { max: 0.15 },
    critical: { min: 3 },
  },
];

export function tierById(id: TierId): Tier {
  const tier = TIERS.find((t) => t.id === id);
  if (tier === undefined) throw new RangeError(`unknown tier ${id}`);
  return tier;
}

const spanOf = (spans: readonly Span[]): Span => ({
  min: Math.min(...spans.map((s) => s.min)),
  max: Math.max(...spans.map((s) => s.max)),
});

/** 该档车数的总区间。 */
export const tierCars = (tier: Tier): Span => spanOf(tier.shapes.map((s) => s.cars));

/** 该档列数的总区间。 */
export const tierColumns = (tier: Tier): Span => spanOf(tier.shapes.map((s) => s.columns));
