// Conditions on game attributes (ADR-0023 §3, ADR-0033): which attributes a condition may name (the product's own and,
// through single source roles, its sources' — `lead.rarity`, at most 4 levels), which ops apply to each attribute type,
// and the conversion between react-querybuilder's query and the contract's `Condition`. Two shapes: groups (OR between
// groups, AND inside a group — grade ladders) and flat (one AND group — item queries, whose `conditions` is a single
// group). Pure functions; the builder itself is `components/forms/condition-builder.tsx`.
import type { components } from "@erp4/api-types";
import type { RuleGroupType, RuleType } from "react-querybuilder";
import { attributeNumber, attributeRange } from "./attribute-number.ts";
import { formatRange } from "./format.ts";

export type Condition = components["schemas"]["Condition"];
type Product = components["schemas"]["Product"];
type Attribute = components["schemas"]["AttributeDeclaration"];
export type ConditionOp = Condition["op"];
type Scalar = string | number | boolean;
type Bounds = { min?: number; max?: number };

/** An attribute a condition can name: its path and a label that says whose attribute it is. */
export interface ConditionField {
  readonly name: string;
  readonly label: string;
  readonly attribute: Attribute;
}

export const MAX_PATH_DEPTH = 4;

/** Ops by attribute type, in the order the builder offers them (the same table as the server's check). */
export const OPS_BY_TYPE: Readonly<Record<Attribute["type"], readonly ConditionOp[]>> = {
  STRING: ["EQ", "IN", "NOT_IN", "LENGTH", "EXISTS"],
  INTEGER: ["RANGE", "EQ", "IN", "NOT_IN", "EXISTS"],
  DECIMAL: ["RANGE", "EQ", "IN", "NOT_IN", "EXISTS"],
  BOOLEAN: ["EQ", "EXISTS"],
  ENUM: ["IN", "EQ", "NOT_IN", "EXISTS"],
  LIST: ["CONTAINS", "LENGTH", "EXISTS"],
};

export const OP_TITLES: Readonly<Record<ConditionOp, string>> = {
  EQ: "等于",
  IN: "属于",
  NOT_IN: "不属于",
  RANGE: "介于",
  CONTAINS: "包含",
  LENGTH: "长度介于",
  EXISTS: "有值",
};

/** The product's attributes, then each single source role's (recursively), as condition fields. */
export function conditionFields(product: Product, products: readonly Product[]): ConditionField[] {
  const walk = (current: Product, prefix: string, label: string, depth: number): ConditionField[] => [
    ...current.attributes.map((attribute) => ({
      name: `${prefix}${attribute.name}`,
      label: `${label}${attribute.title}`,
      attribute,
    })),
    ...(depth + 1 >= MAX_PATH_DEPTH
      ? []
      : current.sources.flatMap((source) => {
          const next = products.find((p) => p.id === source.product_id);
          if (source.many !== null || next === undefined) return [];
          return walk(next, `${prefix}${source.role}.`, `${label}${source.title} · `, depth + 1);
        })),
  ];
  return walk(product, "", "", 0);
}

/** The value a rule starts with when its field or op changes. */
export function defaultValue(op: ConditionOp, attribute: Attribute): unknown {
  if (op === "IN" || op === "NOT_IN") return [];
  if (op === "RANGE" || op === "LENGTH") return {};
  if (op === "EQ" && attribute.type === "BOOLEAN") return true;
  return undefined;
}

const toRule = (condition: Condition): RuleType => ({
  field: condition.attribute,
  operator: condition.op,
  value: "value" in condition ? condition.value : undefined,
});

/** Groups (OR of ANDs) as a builder query; `flat` puts the single group's conditions at the root. */
export function toRuleGroup(groups: readonly (readonly Condition[])[], flat: boolean): RuleGroupType {
  if (flat) return { combinator: "and", rules: (groups[0] ?? []).map(toRule) };
  return { combinator: "or", rules: groups.map((group) => ({ combinator: "and", rules: group.map(toRule) })) };
}

export type GroupsResult =
  | { readonly ok: true; readonly groups: Condition[][] }
  | { readonly ok: false; readonly reason: string };

const isScalar = (value: unknown): value is Scalar => ["string", "number", "boolean"].includes(typeof value);
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

function boundsOf(value: unknown): Bounds | null {
  if (typeof value !== "object" || value === null) return null;
  const { min, max } = value as { min?: unknown; max?: unknown };
  if ((min !== undefined && !isNumber(min)) || (max !== undefined && !isNumber(max))) return null;
  if (min === undefined && max === undefined) return null;
  if (min !== undefined && max !== undefined && min > max) return null;
  return { ...(min === undefined ? {} : { min }), ...(max === undefined ? {} : { max }) };
}

/** One builder rule as a condition, or why it is not complete yet. */
function toCondition(rule: RuleType, fields: readonly ConditionField[]): Condition | string {
  const field = fields.find((f) => f.name === rule.field);
  if (field === undefined) return "有条件还没有选属性";
  const op = rule.operator as ConditionOp;
  if (!OPS_BY_TYPE[field.attribute.type].includes(op)) return `「${field.label}」不能用「${rule.operator}」`;
  const attribute = field.name;
  const value: unknown = rule.value;
  const missing = `「${field.label}」${OP_TITLES[op]}：还没有填值`;
  switch (op) {
    case "EXISTS":
      return { attribute, op };
    case "EQ":
      return isScalar(value) && value !== "" ? { attribute, op, value } : missing;
    case "CONTAINS":
      return (typeof value === "string" && value !== "") || isNumber(value) ? { attribute, op, value } : missing;
    case "IN":
    case "NOT_IN":
      return Array.isArray(value) && value.length > 0 && value.every(isScalar) ? { attribute, op, value } : missing;
    case "RANGE":
    case "LENGTH": {
      const bounds = boundsOf(value);
      return bounds === null
        ? `「${field.label}」${OP_TITLES[op]}：至少填一端，且下限不大于上限`
        : { attribute, op, value: bounds };
    }
  }
}

/** The builder's query as condition groups; incomplete rules make the whole result not ok (nothing is dropped). */
export function fromRuleGroup(query: RuleGroupType, fields: readonly ConditionField[]): GroupsResult {
  const groupRules = query.combinator === "or" ? query.rules : [query];
  const groups: Condition[][] = [];
  for (const group of groupRules) {
    if (!("rules" in group)) return { ok: false, reason: "条件必须放在组里" };
    const conditions: Condition[] = [];
    for (const rule of group.rules) {
      if ("rules" in rule) return { ok: false, reason: "组里不能再嵌套组" };
      const condition = toCondition(rule, fields);
      if (typeof condition === "string") return { ok: false, reason: condition };
      conditions.push(condition);
    }
    if (conditions.length > 0) groups.push(conditions);
  }
  return { ok: true, groups };
}

const enumTitle = (attribute: Attribute, value: Scalar) =>
  attribute.enum_values?.find((entry) => entry.value === value)?.title ?? String(value);

/** A value as people read it: enum titles, 是 / 否, numbers with the unit. */
export function describeValue(attribute: Attribute, value: Scalar): string {
  if (typeof value === "boolean") return value ? "是" : "否";
  if (attribute.enum_values !== null) return enumTitle(attribute, value);
  return typeof value === "number" && attribute.unit !== null ? attributeNumber(attribute, value) : String(value);
}

function describeBounds({ min, max }: Bounds, unit: string): string {
  return formatRange(min, max, unit) ?? "";
}

/** One condition in a line, e.g. 「稀有度 属于 史诗、传说」「攻击 8–15」「主卡 · 元素 有值」. */
export function describeCondition(condition: Condition, fields: readonly ConditionField[]): string {
  const field = fields.find((f) => f.name === condition.attribute);
  const label = field?.label ?? condition.attribute;
  const attribute = field?.attribute;
  const show = (value: Scalar) => (attribute ? describeValue(attribute, value) : String(value));
  switch (condition.op) {
    case "EXISTS":
      return `${label} 有值`;
    case "EQ":
      return `${label} ${OP_TITLES.EQ} ${Array.isArray(condition.value) ? condition.value.join("、") : show(condition.value)}`;
    case "CONTAINS":
      return `${label} ${OP_TITLES.CONTAINS} ${show(condition.value)}`;
    case "IN":
    case "NOT_IN":
      return `${label} ${OP_TITLES[condition.op]} ${condition.value.map(show).join("、")}`;
    case "RANGE":
      return `${label} ${attribute ? (attributeRange(attribute, condition.value.min, condition.value.max) ?? "") : describeBounds(condition.value, "")}`;
    case "LENGTH":
      return `${label} 长度 ${describeBounds(condition.value, "")}`;
  }
}
