// Conditions (ADR-0023 §3, ADR-0007 §2): the same checks for item queries, grade ladders and `matched`. A path names an
// attribute of the product or, through single source roles, of a source (`lead.rarity`, at most 4 levels, never
// through a many-role). `op` must apply to the attribute's type and `value` must fit it. The compiler (infrastructure)
// only ever sees resolved conditions.
import { type Issue, issue } from "./issues.ts";
import { type AttributeSpec, type Catalog, type ProductSpec, scalarTypeOf } from "./products.ts";

type Scalar = string | number | boolean;
type Bounds = { readonly min?: number | undefined; readonly max?: number | undefined };

export type Condition = { readonly attribute: string } & (
  | { readonly op: "EXISTS" }
  // On a LIST attribute the value is the whole list: equal element by element, in order (ADR-0023 §3).
  | { readonly op: "EQ"; readonly value: Scalar | readonly (string | number)[] }
  | { readonly op: "IN" | "NOT_IN"; readonly value: readonly Scalar[] }
  | { readonly op: "RANGE" | "LENGTH"; readonly value: Bounds }
  | { readonly op: "CONTAINS"; readonly value: string | number }
);

/** A condition whose path resolved: the source roles to walk (empty for the item itself) and the attribute at the end. */
export interface ResolvedCondition {
  readonly roles: readonly string[];
  readonly attribute: AttributeSpec;
  readonly condition: Condition;
}

export const MAX_PATH_DEPTH = 4;

/** Ops by the attribute types they apply to. */
const OP_TYPES: Readonly<Record<Condition["op"], readonly AttributeSpec["type"][]>> = {
  EXISTS: ["STRING", "INTEGER", "DECIMAL", "BOOLEAN", "ENUM", "LIST"],
  EQ: ["STRING", "INTEGER", "DECIMAL", "BOOLEAN", "ENUM", "LIST"],
  IN: ["STRING", "INTEGER", "DECIMAL", "BOOLEAN", "ENUM"],
  NOT_IN: ["STRING", "INTEGER", "DECIMAL", "BOOLEAN", "ENUM"],
  RANGE: ["INTEGER", "DECIMAL"],
  CONTAINS: ["LIST"],
  LENGTH: ["STRING", "LIST"],
};

export type PathResolution =
  | { readonly ok: true; readonly roles: readonly string[]; readonly attribute: AttributeSpec }
  | { readonly ok: false; readonly issue: Issue };

/** Resolves `path` from `product`; a failure is an issue at `[]` (the caller places it on `/attribute`). */
export function resolvePath(catalog: Catalog, product: ProductSpec, path: string): PathResolution {
  const segments = path.split(".");
  if (segments.length > MAX_PATH_DEPTH)
    return { ok: false, issue: issue([], "NOT_ALLOWED", `路径最多 ${MAX_PATH_DEPTH} 层`) };
  let current = product;
  const roles = segments.slice(0, -1);
  for (const role of roles) {
    const source = current.sources.find((s) => s.role === role);
    if (source === undefined)
      return { ok: false, issue: issue([], "UNKNOWN_ATTRIBUTE", `「${role}」不是产品 ${current.id} 的来源角色`) };
    if (source.many !== null) return { ok: false, issue: issue([], "NOT_ALLOWED", `路径不能经过多件角色「${role}」`) };
    const next = catalog.product(source.product);
    if (next === undefined)
      return { ok: false, issue: issue([], "UNKNOWN_ATTRIBUTE", `来源角色「${role}」的产品 ${source.product} 不存在`) };
    current = next;
  }
  const name = segments.at(-1) as string;
  const attribute = current.attributes.find((a) => a.name === name);
  if (attribute === undefined)
    return { ok: false, issue: issue([], "UNKNOWN_ATTRIBUTE", `产品 ${current.id} 没有属性「${name}」`) };
  return { ok: true, roles, attribute };
}

function fitsScalar(attribute: AttributeSpec, value: unknown): Issue | null {
  const type = scalarTypeOf(attribute);
  switch (type) {
    case "STRING":
      return typeof value === "string" ? null : issue([], "TYPE_MISMATCH", "应为字符串");
    case "ENUM":
      if (typeof value !== "string") return issue([], "TYPE_MISMATCH", "应为枚举值（字符串）");
      return (attribute.enum_values ?? []).includes(value)
        ? null
        : issue([], "NOT_ALLOWED", `取值不在声明的枚举值内：${(attribute.enum_values ?? []).join(" / ")}`);
    case "INTEGER":
      return Number.isSafeInteger(value) ? null : issue([], "TYPE_MISMATCH", "应为安全整数");
    case "DECIMAL":
      return typeof value === "number" && Number.isFinite(value) ? null : issue([], "TYPE_MISMATCH", "应为有限数字");
    case "BOOLEAN":
      return typeof value === "boolean" ? null : issue([], "TYPE_MISMATCH", "应为布尔值");
  }
}

/** Whether `op` applies to the attribute and `value` fits it; issues are relative to the condition (`op`, `value`). */
export function checkCondition(attribute: AttributeSpec, condition: Condition): Issue[] {
  if (!OP_TYPES[condition.op].includes(attribute.type))
    return [issue(["op"], "NOT_ALLOWED", `${condition.op} 不适用于 ${attribute.type} 类型的属性`)];
  const at = (found: Issue | null, path: readonly (string | number)[]) =>
    found === null ? [] : [{ ...found, path: ["value", ...path] }];
  switch (condition.op) {
    case "EXISTS":
    case "RANGE":
    case "LENGTH":
      return [];
    case "EQ":
      if (attribute.type === "LIST") {
        const list = condition.value;
        if (!Array.isArray(list)) return at(issue([], "TYPE_MISMATCH", "列表属性的 EQ 值应为数组"), []);
        return list.flatMap((value, index) => at(fitsScalar(attribute, value), [index]));
      }
      return at(fitsScalar(attribute, condition.value), []);
    case "CONTAINS":
      return at(fitsScalar(attribute, condition.value), []);
    case "IN":
    case "NOT_IN":
      return condition.value.flatMap((value, index) => at(fitsScalar(attribute, value), [index]));
  }
}

export type ConditionsCheck =
  | { readonly ok: true; readonly resolved: readonly ResolvedCondition[] }
  | { readonly ok: false; readonly issues: readonly Issue[] };

/** Resolves and checks a list of conditions on `product`; issues carry the condition's index. */
export function resolveConditions(
  catalog: Catalog,
  product: ProductSpec,
  conditions: readonly Condition[],
): ConditionsCheck {
  const issues: Issue[] = [];
  const resolved: ResolvedCondition[] = [];
  for (const [index, condition] of conditions.entries()) {
    const path = resolvePath(catalog, product, condition.attribute);
    if (!path.ok) {
      issues.push({ ...path.issue, path: [index, "attribute"] });
      continue;
    }
    const found = checkCondition(path.attribute, condition);
    if (found.length > 0) issues.push(...found.map((i) => ({ ...i, path: [index, ...i.path] })));
    else resolved.push({ roles: path.roles, attribute: path.attribute, condition });
  }
  return issues.length > 0 ? { ok: false, issues } : { ok: true, resolved };
}

/** A grade whose conditions resolved: OR across groups, AND within a group. */
export interface ResolvedGrade {
  readonly id: string;
  readonly groups: readonly (readonly ResolvedCondition[])[];
}

export interface GradeRules {
  readonly id: string;
  readonly groups: readonly (readonly Condition[])[];
}

/**
 * Resolves a ladder against the current declarations. Ladders were checked when they were declared or saved; a
 * condition that no longer resolves (the code changed under a stored snapshot) is a configuration error and throws.
 */
export function resolveGrades(catalog: Catalog, product: ProductSpec, grades: readonly GradeRules[]): ResolvedGrade[] {
  return grades.map((grade) => ({
    id: grade.id,
    groups: grade.groups.map((group) => {
      const check = resolveConditions(catalog, product, group);
      if (!check.ok)
        throw new Error(
          `Grade ${grade.id} of ${catalog.game_id}/${product.id} no longer fits the declarations: ${check.issues
            .map((i) => `${i.path.join("/")} ${i.message}`)
            .join("; ")}`,
        );
      return check.resolved;
    }),
  }));
}

export type SortAttributeCheck =
  | { readonly ok: true; readonly attribute: AttributeSpec }
  | { readonly ok: false; readonly issue: Issue };

/** `sort_attribute` names a scalar (non-LIST) attribute of the product itself. */
export function checkSortAttribute(product: ProductSpec, name: string): SortAttributeCheck {
  const attribute = product.attributes.find((a) => a.name === name);
  if (attribute === undefined)
    return { ok: false, issue: issue(["attribute"], "UNKNOWN_ATTRIBUTE", `产品 ${product.id} 没有属性「${name}」`) };
  if (attribute.type === "LIST") return { ok: false, issue: issue(["attribute"], "NOT_ALLOWED", "不能按列表属性排序") };
  return { ok: true, attribute };
}
