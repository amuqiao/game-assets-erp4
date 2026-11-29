// The one condition compiler (ADR-0023 §3–§4): resolved conditions → SQL over `attributes` jsonb, shared by item
// queries, grading at creation, start-up regrading and `matched`. Rules:
// - every conversion sits behind a `jsonb_typeof` guard inside CASE (PostgreSQL does not order AND operands), so a
//   value whose JSON type no longer matches the declaration (an old item after a type change) counts as missing;
// - EQ / IN / NOT_IN compare jsonb (containment `@>`, typed by construction and able to use the GIN index), so 1 and
//   1.0 are equal and "1" never equals 1;
// - a missing attribute satisfies nothing, NOT_IN included; every leaf is a never-NULL boolean;
// - a source path walks `item_sources` through single roles in one EXISTS per path, so conditions on one path are
//   judged on the same source item.
import { type SQL, sql } from "drizzle-orm";
import type { ResolvedCondition, ResolvedGrade } from "../../domain/conditions.ts";
import type { AttributeSpec } from "../../domain/products.ts";

/** The item a condition is judged on: its id and attributes columns (e.g. `i.id`, `i.attributes`). */
export interface JudgedItem {
  readonly id: SQL;
  readonly attributes: SQL;
}

export const UNGRADED = "UNGRADED";

const jsonParam = (value: unknown) => sql`${JSON.stringify(value)}::jsonb`;

/** `ARRAY[$1, $2, …]::<type>[]` (an empty list is a typed empty array). */
export function arrayOf(values: readonly (string | number)[], type: "text" | "uuid"): SQL {
  return sql`ARRAY[${sql.join(
    values.map((v) => sql`${v}`),
    sql`, `,
  )}]::${sql.raw(type)}[]`;
}
const attributeAt = (attributes: SQL, name: string) => sql`(${attributes} -> ${name}::text)`;

/** True when `v` holds a value of the attribute's declared JSON type (INTEGER also integral); never NULL. */
export function typedValue(attribute: AttributeSpec, v: SQL): SQL {
  switch (attribute.type) {
    case "STRING":
    case "ENUM":
      return sql`COALESCE(jsonb_typeof(${v}) = 'string', false)`;
    case "DECIMAL":
      return sql`COALESCE(jsonb_typeof(${v}) = 'number', false)`;
    case "INTEGER":
      return sql`(CASE WHEN jsonb_typeof(${v}) = 'number' THEN (${v})::numeric % 1 = 0 ELSE false END)`;
    case "BOOLEAN":
      return sql`COALESCE(jsonb_typeof(${v}) = 'boolean', false)`;
    case "LIST":
      return sql`COALESCE(jsonb_typeof(${v}) = 'array', false)`;
  }
}

const guarded = (typed: SQL, then: SQL) => sql`(CASE WHEN ${typed} THEN ${then} ELSE false END)`;

function bounded(subject: SQL, bounds: { readonly min?: number | undefined; readonly max?: number | undefined }): SQL {
  const parts: SQL[] = [];
  if (bounds.min !== undefined) parts.push(sql`${subject} >= ${String(bounds.min)}::numeric`);
  if (bounds.max !== undefined) parts.push(sql`${subject} <= ${String(bounds.max)}::numeric`);
  if (parts.length === 0) throw new Error("A RANGE / LENGTH condition needs min or max");
  return sql.join(parts, sql` AND `);
}

/** One condition on `attributes` (the judged item's, or a source's at the end of a path). */
function leaf(resolved: ResolvedCondition, attributes: SQL): SQL {
  const { attribute, condition } = resolved;
  const name = attribute.name;
  const v = attributeAt(attributes, name);
  const typed = typedValue(attribute, v);
  const has = (value: unknown) => sql`${attributes} @> ${jsonParam({ [name]: value })}`;
  switch (condition.op) {
    case "EXISTS":
      return typed;
    case "EQ":
      return sql`(${typed} AND ${has(condition.value)})`;
    case "IN":
      return sql`(${typed} AND (${sql.join(condition.value.map(has), sql` OR `)}))`;
    case "NOT_IN":
      return sql`(${typed} AND NOT (${sql.join(condition.value.map(has), sql` OR `)}))`;
    case "RANGE":
      return guarded(typed, bounded(sql`(${v})::numeric`, condition.value));
    case "CONTAINS":
      return guarded(typed, sql`${v} @> ${jsonParam([condition.value])}`);
    case "LENGTH":
      return guarded(
        typed,
        bounded(
          attribute.type === "LIST" ? sql`jsonb_array_length(${v})` : sql`char_length(${v} #>> '{}')`,
          condition.value,
        ),
      );
  }
}

/** Conditions sharing one source path, judged together on the source item at its end (one EXISTS). */
function onPath(roles: readonly string[], group: readonly ResolvedCondition[], item: JudgedItem): SQL {
  if (roles.length === 0)
    return sql.join(
      group.map((c) => leaf(c, item.attributes)),
      sql` AND `,
    );
  const from: SQL[] = [];
  const where: SQL[] = [];
  roles.forEach((role, index) => {
    const link = sql.raw(`l${index}`);
    const source = sql.raw(`s${index}`);
    const parent = index === 0 ? item.id : sql.raw(`s${index - 1}.id`);
    const linkOn = sql`${link}.item_id = ${parent} AND ${link}.role = ${role}::text`;
    if (index === 0) {
      from.push(sql`items.item_sources ${link}`);
      where.push(linkOn);
    } else from.push(sql`JOIN items.item_sources ${link} ON ${linkOn}`);
    from.push(sql`JOIN items.items ${source} ON ${source}.id = ${link}.source_item_id`);
  });
  const leafAttributes = sql.raw(`s${roles.length - 1}.attributes`);
  where.push(...group.map((c) => leaf(c, leafAttributes)));
  return sql`EXISTS (SELECT 1 FROM ${sql.join(from, sql` `)} WHERE ${sql.join(where, sql` AND `)})`;
}

/** All of `conditions` (AND); conditions on the same source path are judged on one source item. */
export function allOf(conditions: readonly ResolvedCondition[], item: JudgedItem): SQL {
  if (conditions.length === 0) return sql`true`;
  const byPath = new Map<string, ResolvedCondition[]>();
  for (const condition of conditions) {
    const key = condition.roles.join(".");
    byPath.set(key, [...(byPath.get(key) ?? []), condition]);
  }
  return sql`(${sql.join(
    [...byPath.values()].map((group) => onPath(group[0]?.roles ?? [], group, item)),
    sql` AND `,
  )})`;
}

/** A grade holds when any of its groups holds. */
function gradeHolds(grade: ResolvedGrade, item: JudgedItem): SQL {
  if (grade.groups.length === 0) return sql`false`;
  return sql`(${sql.join(
    grade.groups.map((group) => allOf(group, item)),
    sql` OR `,
  )})`;
}

/** The item's grade: the first grade (highest first) that holds, else UNGRADED. */
export function gradeOf(grades: readonly ResolvedGrade[], item: JudgedItem): SQL {
  if (grades.length === 0) return sql`${UNGRADED}::text`;
  return sql`(CASE ${sql.join(
    grades.map((grade) => sql`WHEN ${gradeHolds(grade, item)} THEN ${grade.id}::text`),
    sql` `,
  )} ELSE ${UNGRADED}::text END)`;
}

/**
 * The sort key of a scalar attribute (ADR-0007 §2): typed by the declaration, NULL when missing or of another type so
 * `NULLS LAST` puts it at the end. ENUM sorts in declaration order.
 */
export function sortKey(attribute: AttributeSpec, attributes: SQL): SQL {
  const v = attributeAt(attributes, attribute.name);
  const typed = typedValue(attribute, v);
  switch (attribute.type) {
    case "STRING":
      return sql`(CASE WHEN ${typed} THEN ${v} #>> '{}' END)`;
    case "ENUM":
      return sql`(CASE WHEN ${typed} THEN array_position(${arrayOf(attribute.enum_values ?? [], "text")}, ${v} #>> '{}') END)`;
    case "INTEGER":
    case "DECIMAL":
      return sql`(CASE WHEN ${typed} THEN (${v})::numeric END)`;
    case "BOOLEAN":
      return sql`(CASE WHEN ${typed} THEN (${v})::boolean END)`;
    case "LIST":
      throw new Error(`LIST attribute ${attribute.name} has no sort key`);
  }
}
