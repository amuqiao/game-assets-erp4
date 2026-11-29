// 测试辅助：按产品声明的类型与约束核对属性值（ADR-0023 §1），与平台建件时的检查同口径；返回问题，空表示可接受。
import type { AttributeDeclaration, AttributeValue, ProductDeclaration } from "@erp4/sdk";

function scalarProblems(attribute: AttributeDeclaration, type: string, value: unknown): string[] {
  const c = attribute.constraints ?? {};
  switch (type) {
    case "STRING": {
      if (typeof value !== "string") return ["not a string"];
      const length = [...value].length;
      return [
        ...(c.min_length !== undefined && length < c.min_length ? ["too short"] : []),
        ...(c.max_length !== undefined && length > c.max_length ? ["too long"] : []),
      ];
    }
    case "INTEGER":
    case "DECIMAL": {
      if (typeof value !== "number" || !Number.isFinite(value)) return ["not a finite number"];
      if (type === "INTEGER" && !Number.isSafeInteger(value)) return ["not a safe integer"];
      return [
        ...(c.min !== undefined && value < c.min ? ["below min"] : []),
        ...(c.max !== undefined && value > c.max ? ["above max"] : []),
      ];
    }
    case "BOOLEAN":
      return typeof value === "boolean" ? [] : ["not a boolean"];
    case "ENUM":
      return (attribute.enum_values ?? []).some((e) => e.value === value) ? [] : [`"${String(value)}" is not declared`];
    default:
      return [`unknown type ${type}`];
  }
}

function valueProblems(attribute: AttributeDeclaration, value: AttributeValue): string[] {
  if (attribute.type !== "LIST") return scalarProblems(attribute, attribute.type, value);
  if (!Array.isArray(value)) return ["not a list"];
  const c = attribute.constraints ?? {};
  return [
    ...(c.min_items !== undefined && value.length < c.min_items ? ["too few items"] : []),
    ...(c.max_items !== undefined && value.length > c.max_items ? ["too many items"] : []),
    ...value.flatMap((v) => scalarProblems(attribute, attribute.item_type ?? "", v)),
  ];
}

export function attributeProblems(product: ProductDeclaration, values: Readonly<Record<string, AttributeValue>>) {
  const problems: string[] = [];
  for (const key of Object.keys(values))
    if (!product.attributes.some((a) => a.name === key)) problems.push(`${key}: not declared`);
  for (const attribute of product.attributes) {
    const value = values[attribute.name];
    if (value === undefined) {
      if (attribute.required) problems.push(`${attribute.name}: required`);
      continue;
    }
    for (const problem of valueProblems(attribute, value)) problems.push(`${attribute.name}: ${problem}`);
  }
  return problems;
}
