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
      // A list is equal as a whole, in order (jsonb equality); containment `@>` would also match subsets and reorders.
      if (Array.isArray(condition.value)) return sql`(${typed} AND ${v} = ${jsonParam(condition.value)})`;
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

// ── Grading (gradedItems) ───────────────────────────────────────────────────────────────────────────────────────────
// A whole ladder (up to 50 grades × 8 groups × 20 conditions) is judged on every item of a product. Compiled inline
// with `allOf` that is one EXISTS subplan per group and path (hundreds) and every guard and conversion repeated per
// condition. Instead, in one statement:
// - every source path is joined once (LEFT JOIN of a derived table), giving the attributes at its end;
// - every (path, attribute) the ladder reads is extracted once into a column of a fenced subquery (`OFFSET 0` keeps
//   the planner from inlining the columns back into every use): its type guard, and as needed its jsonb value, its
//   scalar (text / numeric / boolean by the declared type, NULL unless typed) and its length; a condition that two
//   groups share is a column too, judged once per row;
// - the ladder becomes one CASE over those columns: the index of the first grade that holds, grades highest first;
// - a single role holds at most one source in practice, but nothing in the table forbids more (a role whose `many`
//   changed in code). `allOf` judges a group's conditions on one path against one source and different paths
//   independently; over the join's rows (one per combination of sources) that is the smallest grade index found on
//   any row, so with source paths the rows of an item are grouped and the minimum index taken.
// The leaves keep `leaf`'s rules: a value of another JSON type, a missing attribute and a missing source satisfy
// nothing (NOT_IN included). EQ / IN / NOT_IN compare the typed scalar, which is equal exactly when jsonb containment
// says so for these types (numbers by value, strings byte for byte). `grading-equivalence.test.ts` checks the result
// against grading by `allOf` on random ladders and items.

interface Extracted {
  /** The type guard (never NULL). */
  readonly typed: SQL;
  /** The jsonb value (LIST containment). */
  readonly value: () => SQL;
  /** The scalar as SQL text / numeric / boolean by the declared type; NULL unless typed. */
  readonly scalar: () => SQL;
  /** The string's or list's length; NULL unless typed. */
  readonly length: () => SQL;
}

/** The SQL type a scalar attribute's values compare as (equal exactly when the jsonb values are equal). */
function scalarType(attribute: AttributeSpec): "text" | "numeric" | "boolean" {
  switch (attribute.type) {
    case "STRING":
    case "ENUM":
      return "text";
    case "INTEGER":
    case "DECIMAL":
      return "numeric";
    case "BOOLEAN":
      return "boolean";
    case "LIST":
      throw new Error(`LIST attribute ${attribute.name} has no scalar value`);
  }
}

const scalarParam = (attribute: AttributeSpec, value: unknown) =>
  sql`${typeof value === "number" ? String(value) : value}::${sql.raw(scalarType(attribute))}`;

/** The fenced subquery's columns, each extracted once and named `c<n>`. */
class Extraction {
  readonly columns: SQL[] = [];
  private readonly byKey = new Map<string, SQL>();
  private readonly paths = new Map<string, { alias: string; roles: readonly string[] }>();

  /** The column for `key`, added on first use; `inline` returns the expression itself (for another column's body). */
  column(key: string, expr: () => SQL, inline = false): SQL {
    if (inline) return expr();
    const found = this.byKey.get(key);
    if (found !== undefined) return found;
    const name = `c${this.columns.length}`;
    this.columns.push(sql`${expr()} AS ${sql.raw(name)}`);
    const ref = sql.raw(`x.${name}`);
    this.byKey.set(key, ref);
    return ref;
  }

  /** The attributes at the end of `roles` (the judged item's for no roles). */
  attributesAt(roles: readonly string[], item: JudgedItem): SQL {
    if (roles.length === 0) return item.attributes;
    const key = JSON.stringify(roles);
    let path = this.paths.get(key);
    if (path === undefined) {
      path = { alias: `p${this.paths.size}`, roles };
      this.paths.set(key, path);
    }
    return sql.raw(`${path.alias}.attributes`);
  }

  get hasPaths(): boolean {
    return this.paths.size > 0;
  }

  /** One LEFT JOIN per source path: the attributes of the source item at its end (none: NULL). */
  joins(item: JudgedItem): SQL {
    return sql.join(
      [...this.paths.values()].map(({ alias, roles }) => {
        const chain: SQL[] = [];
        roles.forEach((role, index) => {
          const link = sql.raw(`l${index}`);
          const source = sql.raw(`s${index}`);
          if (index > 0)
            chain.push(
              sql`JOIN items.item_sources ${link} ON ${link}.item_id = ${sql.raw(`s${index - 1}.id`)} AND ${link}.role = ${role}::text`,
            );
          chain.push(sql`JOIN items.items ${source} ON ${source}.id = ${link}.source_item_id`);
        });
        const last = sql.raw(`s${roles.length - 1}.attributes`);
        return sql`LEFT JOIN (SELECT l0.item_id, ${last} AS attributes FROM items.item_sources l0 ${sql.join(chain, sql` `)}
                              WHERE l0.role = ${roles[0]}::text) ${sql.raw(alias)}
                   ON ${sql.raw(alias)}.item_id = ${item.id}`;
      }),
      sql` `,
    );
  }

  /** The extracted forms of one attribute at the end of `roles`. */
  attribute(roles: readonly string[], attribute: AttributeSpec, item: JudgedItem, inline: boolean): Extracted {
    const at = this.attributesAt(roles, item);
    const base = `${JSON.stringify(roles)}|${attribute.name}|${attribute.type}`;
    const v = attributeAt(at, attribute.name);
    const typed = this.column(`${base}|typed`, () => typedValue(attribute, v), inline);
    return {
      typed,
      value: () => this.column(`${base}|value`, () => v, inline),
      scalar: () =>
        this.column(
          `${base}|scalar`,
          () => {
            const type = scalarType(attribute);
            const as = type === "text" ? sql`${v} #>> '{}'` : sql`(${v})::${sql.raw(type)}`;
            return sql`(CASE WHEN ${typedValue(attribute, v)} THEN ${as} END)`;
          },
          inline,
        ),
      length: () =>
        this.column(
          `${base}|length`,
          () =>
            sql`(CASE WHEN ${typedValue(attribute, v)} THEN ${
              attribute.type === "LIST" ? sql`jsonb_array_length(${v})` : sql`char_length(${v} #>> '{}')`
            } END)`,
          inline,
        ),
    };
  }
}

/** One condition over extracted columns (`inline`: over the attributes themselves); never NULL. */
function extractedLeaf(resolved: ResolvedCondition, extraction: Extraction, item: JudgedItem, inline: boolean): SQL {
  const { attribute, condition } = resolved;
  const x = extraction.attribute(resolved.roles, attribute, item, inline);
  const anyOf = (values: readonly unknown[]) =>
    sql`${x.scalar()} IN (${sql.join(
      values.map((value) => scalarParam(attribute, value)),
      sql`, `,
    )})`;
  switch (condition.op) {
    case "EXISTS":
      return x.typed;
    case "EQ":
      if (Array.isArray(condition.value)) return sql`(${x.typed} AND ${x.value()} = ${jsonParam(condition.value)})`;
      return sql`(${x.typed} AND ${x.scalar()} = ${scalarParam(attribute, condition.value)})`;
    case "IN":
      return sql`(${x.typed} AND ${anyOf(condition.value)})`;
    case "NOT_IN":
      return sql`(${x.typed} AND NOT ${anyOf(condition.value)})`;
    case "RANGE":
      return sql`(${x.typed} AND ${bounded(x.scalar(), condition.value)})`;
    case "CONTAINS":
      return sql`(${x.typed} AND ${x.value()} @> ${jsonParam([condition.value])})`;
    case "LENGTH":
      return sql`(${x.typed} AND ${bounded(x.length(), condition.value)})`;
  }
}

const conditionKey = (c: ResolvedCondition) =>
  JSON.stringify([c.roles, c.attribute.name, c.attribute.type, c.condition]);

/**
 * A group (AND) over extracted columns; a repeated condition is judged once (AND is idempotent). A condition that
 * other groups share (`shared`) is itself a column, judged once per row; the others are judged in place.
 */
function extractedGroup(
  group: readonly ResolvedCondition[],
  extraction: Extraction,
  item: JudgedItem,
  shared: ReadonlySet<string>,
): SQL {
  // Order does not change an AND of never-NULL, never-failing leaves; valued checks go first since they usually
  // decide, presence checks (usually true) last.
  const distinct = [...new Map(group.map((c) => [conditionKey(c), c])).values()].sort(
    (a, b) => Number(a.condition.op === "EXISTS") - Number(b.condition.op === "EXISTS"),
  );
  if (distinct.length === 0) return sql`true`;
  return sql`(${sql.join(
    distinct.map((c) => {
      const key = conditionKey(c);
      return shared.has(key)
        ? extraction.column(`leaf|${key}`, () => extractedLeaf(c, extraction, item, true))
        : extractedLeaf(c, extraction, item, false);
    }),
    sql` AND `,
  )})`;
}

/**
 * The grade of every item `scope` selects (a condition over `i`, the item in `items.items i`), judged by `grades`
 * (highest first; UNGRADED when none holds): a query of `(id, grade)`, one row per item.
 */
export function gradedItems(grades: readonly ResolvedGrade[], scope: SQL): SQL {
  const item: JudgedItem = { id: sql.raw("i.id"), attributes: sql.raw("i.attributes") };
  const extraction = new Extraction();
  const distinctGroups = grades.map((grade) => [
    ...new Map(grade.groups.map((group) => [JSON.stringify(group.map(conditionKey)), group] as const)).values(),
  ]);
  // A condition two groups use is judged once per row; EXISTS already is a column (the type guard).
  const uses = new Map<string, number>();
  for (const group of distinctGroups.flat())
    for (const [key, c] of new Map(group.map((c) => [conditionKey(c), c])))
      if (c.condition.op !== "EXISTS") uses.set(key, (uses.get(key) ?? 0) + 1);
  const shared = new Set([...uses].filter(([, n]) => n > 1).map(([key]) => key));
  const holds = distinctGroups.map((groups) => {
    if (groups.length === 0) return sql`false`;
    return sql`(${sql.join(
      groups.map((group) => extractedGroup(group, extraction, item, shared)),
      sql` OR `,
    )})`;
  });
  const rank =
    grades.length === 0
      ? sql`0`
      : sql`(CASE ${sql.join(
          holds.map((h, index) => sql`WHEN ${h} THEN ${sql.raw(String(index))}`),
          sql` `,
        )} ELSE ${sql.raw(String(grades.length))} END)`;
  const ids = arrayOf([...grades.map((g) => g.id), UNGRADED], "text");
  const extracted = sql`SELECT i.id${sql.join(
    extraction.columns.map((c) => sql`, ${c}`),
    sql``,
  )} FROM items.items i ${extraction.joins(item)} WHERE ${scope} OFFSET 0`;
  if (!extraction.hasPaths) return sql`SELECT x.id, (${ids})[${rank} + 1] AS grade FROM (${extracted}) x`;
  // Ranked before grouping (a second fence), so only (id, rank) is sorted or hashed, not the extracted columns.
  return sql`SELECT r.id, (${ids})[min(r.rank) + 1] AS grade
             FROM (SELECT x.id, ${rank} AS rank FROM (${extracted}) x OFFSET 0) r GROUP BY r.id`;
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
