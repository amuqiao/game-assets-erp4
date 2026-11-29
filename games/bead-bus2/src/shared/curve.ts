// 难度曲线（B2-0008 §5 草案，暂定）：初始 8 行 + 循环 4 行。每行在所属档位的量之内收窄车数与颜色数，列数取档位的
// 列数；珠子区间由行推出（B2-0008 §1），不另行配置。画作准入、出关与导出器读同一张表。
import { type Span, type Tier, type TierId, tierById, tierColumns } from "./tiers.ts";

export interface CurveRowSpec {
  readonly key: string;
  readonly tier: TierId;
  readonly cars: Span;
  readonly colors: Span;
  /** 这一行在节奏里的作用（只给人看）。 */
  readonly role?: string;
}

export const INITIAL_ROWS: readonly CurveRowSpec[] = [
  { key: "p1", tier: "intro", cars: { min: 10, max: 12 }, colors: { min: 3, max: 3 }, role: "上手" },
  { key: "p2", tier: "intro", cars: { min: 12, max: 14 }, colors: { min: 3, max: 4 } },
  { key: "p3", tier: "intro", cars: { min: 14, max: 16 }, colors: { min: 4, max: 4 } },
  { key: "p4", tier: "casual", cars: { min: 14, max: 18 }, colors: { min: 4, max: 4 }, role: "第一次要想" },
  { key: "p5", tier: "casual", cars: { min: 16, max: 20 }, colors: { min: 4, max: 5 } },
  { key: "p6", tier: "intro", cars: { min: 12, max: 16 }, colors: { min: 3, max: 4 }, role: "喘息" },
  { key: "p7", tier: "casual", cars: { min: 18, max: 22 }, colors: { min: 5, max: 5 } },
  { key: "p8", tier: "casual", cars: { min: 20, max: 24 }, colors: { min: 5, max: 6 } },
];

export const CYCLE_ROWS: readonly CurveRowSpec[] = [
  { key: "c1", tier: "casual", cars: { min: 20, max: 24 }, colors: { min: 5, max: 6 }, role: "常规" },
  { key: "c2", tier: "casual", cars: { min: 20, max: 24 }, colors: { min: 5, max: 6 }, role: "常规" },
  { key: "c3", tier: "challenge", cars: { min: 22, max: 30 }, colors: { min: 5, max: 7 }, role: "难关" },
  { key: "c4", tier: "intro", cars: { min: 14, max: 16 }, colors: { min: 4, max: 4 }, role: "喘息" },
];

export const CURVE_ROWS: readonly CurveRowSpec[] = [...INITIAL_ROWS, ...CYCLE_ROWS];

/** 关序（从 1 起）对应的行：先走初始行，之后循环。 */
export function curveRowAtPosition(position: number): CurveRowSpec {
  if (!Number.isSafeInteger(position) || position < 1) throw new RangeError(`position must be ≥ 1, got ${position}`);
  const index = position - 1;
  const row =
    index < INITIAL_ROWS.length ? INITIAL_ROWS[index] : CYCLE_ROWS[(index - INITIAL_ROWS.length) % CYCLE_ROWS.length];
  if (row === undefined) throw new RangeError(`no curve row at position ${position}`);
  return row;
}

export function curveRowByKey(key: string): CurveRowSpec {
  const row = CURVE_ROWS.find((r) => r.key === key);
  if (row === undefined) throw new RangeError(`unknown curve row ${key}`);
  return row;
}

export const rowTier = (row: CurveRowSpec): Tier => tierById(row.tier);

/** 行的列数区间：取所属档位的列数。 */
export const rowColumns = (row: CurveRowSpec): Span => tierColumns(rowTier(row));

/**
 * 行推出的珠子区间（B2-0008 §1）：车数 `[Tmin, Tmax]`、座位硬区间 `[lo, hi]`、颜色上限 `C`，
 * 珠子 ∈ `[(Tmin + C)·lo, (Tmax − C)·hi]`（扣掉逐色取整的余量）。
 */
export function rowBeads(row: CurveRowSpec): Span {
  const { seats } = rowTier(row);
  const c = row.colors.max;
  return { min: (row.cars.min + c) * seats.min, max: (row.cars.max - c) * seats.max };
}

/** 行的中文说明，如「p1：入门，10–12 车，3 色」。 */
export function rowTitle(row: CurveRowSpec): string {
  const colors = row.colors.min === row.colors.max ? `${row.colors.min}` : `${row.colors.min}–${row.colors.max}`;
  return `${row.key}：${rowTier(row).title}，${row.cars.min}–${row.cars.max} 车，${colors} 色`;
}
