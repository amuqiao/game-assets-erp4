// Attribute values against the product's declaration (ADR-0023 §1): every value has its attribute's type and fits its
// constraints; required attributes are present; an optional attribute without a value has no key (JSON null is a type
// error, never "absent"); unknown names are refused. String lengths count code points, as SQL `char_length` does, so
// the declared limits and the LENGTH condition measure the same thing.
import { type Issue, issue } from "./issues.ts";
import { type AttributeSpec, type ProductSpec, scalarTypeOf } from "./products.ts";

export type StoredValue = string | number | boolean | readonly (string | number)[];

/** Code points, not UTF-16 units. */
export function textLength(value: string): number {
  let count = 0;
  for (const _ of value) count += 1;
  return count;
}

function checkScalar(attribute: AttributeSpec, value: unknown, path: readonly (string | number)[]): Issue[] {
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

function checkValue(attribute: AttributeSpec, value: unknown): Issue[] {
  const path = [attribute.name];
  if (attribute.type !== "LIST") return checkScalar(attribute, value, path);
  if (!Array.isArray(value)) return [issue(path, "TYPE_MISMATCH", "应为数组")];
  const { min_items, max_items } = attribute.constraints;
  if (min_items !== undefined && value.length < min_items) return [issue(path, "TOO_SHORT", `至少 ${min_items} 项`)];
  if (max_items !== undefined && value.length > max_items) return [issue(path, "TOO_LONG", `最多 ${max_items} 项`)];
  return value.flatMap((element, index) => checkScalar(attribute, element, [attribute.name, index]));
}

export interface CheckedAttributes {
  readonly values: Readonly<Record<string, StoredValue>>;
  readonly issues: readonly Issue[];
}

/** Checks `input` against the product; `values` holds exactly the declared attributes that were given. */
export function checkAttributes(product: ProductSpec, input: Readonly<Record<string, unknown>>): CheckedAttributes {
  const issues: Issue[] = [];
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
