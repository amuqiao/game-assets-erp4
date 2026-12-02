// 属性值对产品声明的检查（ADR-0023 §1，ADR-0027 §7）：每个值是其属性的类型且合约束；必填属性在；没有值的可选属性没有键
// （JSON null 是类型错误，不是「缺省」）；未知名字拒绝。字符串长度按码点计，与 SQL `char_length` 一致，声明的上限与
// LENGTH 条件量的是同一个东西。纯函数：items 入库校验与 `@erp4/sdk/testing` 的 Job 夹具共用这一份，不各写一份。
import type { AttributeItemType, AttributeType } from "./enums.ts";

/** 检查需要的属性形状；items 的 `AttributeSpec` 与由产品声明转出的形状都满足它。 */
export interface AttributeCheckSpec {
  readonly name: string;
  readonly type: AttributeType;
  /** 仅 LIST。 */
  readonly item_type: AttributeItemType | null;
  readonly constraints: {
    readonly min?: number | undefined;
    readonly max?: number | undefined;
    readonly min_length?: number | undefined;
    readonly max_length?: number | undefined;
    readonly min_items?: number | undefined;
    readonly max_items?: number | undefined;
  };
  /** ENUM（或 LIST of ENUM）的取值。 */
  readonly enum_values: readonly string[] | null;
  readonly required: boolean;
}

export type AttributeIssueCode =
  | "REQUIRED"
  | "TYPE_MISMATCH"
  | "OUT_OF_RANGE"
  | "TOO_LONG"
  | "TOO_SHORT"
  | "UNKNOWN_ATTRIBUTE"
  | "NOT_ALLOWED";

export interface AttributeIssue {
  readonly path: readonly (string | number)[];
  readonly code: AttributeIssueCode;
  readonly message: string;
}

export type StoredValue = string | number | boolean | readonly (string | number)[];

export interface CheckedAttributes {
  readonly values: Readonly<Record<string, StoredValue>>;
  readonly issues: readonly AttributeIssue[];
}

const issue = (path: readonly (string | number)[], code: AttributeIssueCode, message: string): AttributeIssue => ({
  path,
  code,
  message,
});

/** 码点数，不是 UTF-16 单元。 */
export function textLength(value: string): number {
  let count = 0;
  for (const _ of value) count += 1;
  return count;
}

function scalarTypeOf(attribute: AttributeCheckSpec): AttributeItemType | "BOOLEAN" {
  if (attribute.type === "LIST") {
    if (attribute.item_type === null) throw new Error(`LIST attribute ${attribute.name} has no item_type`);
    return attribute.item_type;
  }
  return attribute.type;
}

function checkScalar(
  attribute: AttributeCheckSpec,
  value: unknown,
  path: readonly (string | number)[],
): AttributeIssue[] {
  const type = scalarTypeOf(attribute);
  const { min, max, min_length, max_length } = attribute.constraints;
  switch (type) {
    case "STRING": {
      if (typeof value !== "string") return [issue(path, "TYPE_MISMATCH", "应为字符串")];
      const length = textLength(value);
      if (min_length !== undefined && length < min_length)
        return [issue(path, "TOO_SHORT", `长度不能少于 ${min_length}`)];
      if (max_length !== undefined && length > max_length)
        return [issue(path, "TOO_LONG", `长度不能超过 ${max_length}`)];
      return [];
    }
    case "ENUM":
      if (typeof value !== "string") return [issue(path, "TYPE_MISMATCH", "应为枚举值（字符串）")];
      if (!(attribute.enum_values ?? []).includes(value))
        return [issue(path, "NOT_ALLOWED", `取值不在声明的枚举值内：${(attribute.enum_values ?? []).join(" / ")}`)];
      return [];
    case "INTEGER":
    case "DECIMAL": {
      if (type === "INTEGER" ? !Number.isSafeInteger(value) : typeof value !== "number" || !Number.isFinite(value))
        return [issue(path, "TYPE_MISMATCH", type === "INTEGER" ? "应为安全整数" : "应为有限数字")];
      const n = value as number;
      if (min !== undefined && n < min) return [issue(path, "OUT_OF_RANGE", `不能小于 ${min}`)];
      if (max !== undefined && n > max) return [issue(path, "OUT_OF_RANGE", `不能大于 ${max}`)];
      return [];
    }
    case "BOOLEAN":
      return typeof value === "boolean" ? [] : [issue(path, "TYPE_MISMATCH", "应为布尔值")];
  }
}

function checkValue(attribute: AttributeCheckSpec, value: unknown): AttributeIssue[] {
  const path = [attribute.name];
  if (attribute.type !== "LIST") return checkScalar(attribute, value, path);
  if (!Array.isArray(value)) return [issue(path, "TYPE_MISMATCH", "应为数组")];
  const { min_items, max_items } = attribute.constraints;
  if (min_items !== undefined && value.length < min_items) return [issue(path, "TOO_SHORT", `至少 ${min_items} 项`)];
  if (max_items !== undefined && value.length > max_items) return [issue(path, "TOO_LONG", `最多 ${max_items} 项`)];
  return value.flatMap((element, index) => checkScalar(attribute, element, [attribute.name, index]));
}

/** 按产品的属性检查 `input`；`values` 恰好是给了值的已声明属性。 */
export function checkAttributes(
  product: { readonly attributes: readonly AttributeCheckSpec[] },
  input: Readonly<Record<string, unknown>>,
): CheckedAttributes {
  const issues: AttributeIssue[] = [];
  const values: Record<string, StoredValue> = {};
  const declared = new Map(product.attributes.map((a) => [a.name, a]));
  for (const name of Object.keys(input).sort()) {
    if (!declared.has(name)) issues.push(issue([name], "UNKNOWN_ATTRIBUTE", "产品没有这个属性"));
  }
  for (const attribute of product.attributes) {
    if (!Object.hasOwn(input, attribute.name)) {
      if (attribute.required) issues.push(issue([attribute.name], "REQUIRED", "必填"));
      continue;
    }
    const value = input[attribute.name];
    if (value === null || value === undefined) {
      issues.push(issue([attribute.name], "TYPE_MISMATCH", "不能为 null；可选属性没有值时不要给这个键"));
      continue;
    }
    const found = checkValue(attribute, value);
    if (found.length > 0) issues.push(...found);
    else values[attribute.name] = value as StoredValue;
  }
  return { values, issues };
}
