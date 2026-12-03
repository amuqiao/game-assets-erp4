// 属性数值的显示与输入（ADR-0023 比例约定）：`DECIMAL` 声明 `unit: "%"` 时存的是 0–1 的比例，工作台一律按 ×100
// 显示与输入（「51.2 %」），存储、接口、CSV 与档位条件仍是 0–1。别的单位原样跟在数值后面。
import type { components } from "@erp4/api-types";
import { formatNumber, formatRange } from "./format.ts";

type Attribute = Pick<components["schemas"]["AttributeDeclaration"], "type" | "item_type" | "unit">;

/** 是否是按百分比显示的比例属性。 */
export const isRatio = (attribute: Attribute): boolean =>
  attribute.unit === "%" && (attribute.type === "DECIMAL" || attribute.item_type === "DECIMAL");

// ×100 与 ÷100 会带出浮点尾数（0.512 × 100 = 51.20000000000001），按 12 位有效数字收回。
const clean = (value: number) => Number(value.toPrecision(12));

/** 存储值 → 人看到与输入的值。 */
export const shownValue = (attribute: Attribute, value: number): number =>
  isRatio(attribute) ? clean(value * 100) : value;

/** 人输入的值 → 存储值。 */
export const storedValue = (attribute: Attribute, value: number): number =>
  isRatio(attribute) ? clean(value / 100) : value;

/** 一个数值属性值的文字：分组、小数最多四位，带单位（「51.2 %」「24 格」）。 */
export function attributeNumber(attribute: Attribute, value: number): string {
  const decimal = attribute.type === "DECIMAL" || attribute.item_type === "DECIMAL";
  const text = formatNumber(shownValue(attribute, value), decimal);
  return attribute.unit === null ? text : `${text} ${attribute.unit}`;
}

/** 声明的数值区间（`constraints.min`–`max`），按显示口径；两端都没有时为 null。 */
export const attributeRange = (
  attribute: Attribute,
  min: number | null | undefined,
  max: number | null | undefined,
): string | null =>
  formatRange(
    min == null ? min : shownValue(attribute, min),
    max == null ? max : shownValue(attribute, max),
    attribute.unit ?? "",
  );
