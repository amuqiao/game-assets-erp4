// Differential test of the grading compiler (ADR-0023 §3–§4): `gradedItems` (one statement, extracted columns, one
// join per source path) must grade every item exactly as the reference does — the first grade, highest first, one of
// whose groups holds by `allOf`, the compiler item queries filter with (one EXISTS per source path). Random ladders
// over random items: missing attributes, values of another JSON type (strings for numbers, non-integral INTEGERs,
// arrays, JSON null), lists, single-role paths one and two levels deep that are missing, lead to deleted items or
// (an anomaly the table allows) hold two sources, repeated conditions and groups, empty groups and grade lists.

import { type SQL, sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { Condition, ResolvedCondition, ResolvedGrade } from "../../domain/conditions.ts";
import type { AttributeSpec } from "../../domain/products.ts";
import { allOf, gradedItems, type JudgedItem, UNGRADED } from "../../infrastructure/sql/conditions.ts";
import { type Harness, openHarness } from "./harness.ts";

const SEED = Number(process.env.ERP4_GRADING_SEED ?? 20261129);
// 样本量：每张随机等级表一条查询，耗时随 LADDERS 线性增长；换种子（ERP4_GRADING_SEED）比加样本更能扩大覆盖。
const ITEMS = 200;
const LADDERS = 80;

/** mulberry32: a small seeded generator, so a failure names the seed that reproduces it. */
function random(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n: number) => Math.floor(next() * n);
  const pick = <T>(values: readonly T[]): T => values[int(values.length)] as T;
  return { next, int, pick, chance: (p: number) => next() < p };
}
type Random = ReturnType<typeof random>;

const spec = (name: string, type: AttributeSpec["type"]): AttributeSpec =>
  ({
    name,
    type,
    item_type: type === "LIST" ? "STRING" : null,
    constraints: {},
    enum_values: type === "ENUM" ? ["N", "R", "SR"] : null,
    required: false,
  }) as unknown as AttributeSpec;

const ATTRIBUTES = [
  spec("s", "STRING"),
  spec("e", "ENUM"),
  spec("n", "INTEGER"),
  spec("d", "DECIMAL"),
  spec("b", "BOOLEAN"),
  spec("l", "LIST"),
];
const PATHS: readonly (readonly string[])[] = [[], [], ["lead"], ["alt"], ["lead", "lead"], ["alt", "lead"]];
const STRINGS = ["", "a", "ab", "abc", "🐉"];
const NUMBERS = [-1, 0, 1, 1.5, 2, 3, 10];

/** A value of the attribute's declared type. */
function typedValueOf(r: Random, attribute: AttributeSpec): unknown {
  switch (attribute.type) {
    case "STRING":
      return r.pick(STRINGS);
    case "ENUM":
      return r.pick(["N", "R", "SR"]);
    case "INTEGER":
      return r.pick([-1, 0, 1, 2, 3, 10]);
    case "DECIMAL":
      return r.pick(NUMBERS);
    case "BOOLEAN":
      return r.chance(0.5);
    case "LIST":
      return Array.from({ length: r.int(3) }, () => r.pick(STRINGS));
  }
}

function attributesOf(r: Random): Record<string, unknown> {
  const attributes: Record<string, unknown> = {};
  for (const attribute of ATTRIBUTES) {
    const roll = r.next();
    if (roll < 0.25) continue;
    if (roll < 0.8) attributes[attribute.name] = typedValueOf(r, attribute);
    // Another JSON type than declared (an old item after a type change), JSON null, a non-integral INTEGER.
    else attributes[attribute.name] = r.pick<unknown>(["1", 1, 2.5, true, ["a"], { a: 1 }, null, "N"]);
  }
  return attributes;
}

function conditionOf(r: Random): ResolvedCondition {
  const attribute = r.pick(ATTRIBUTES);
  const roles = r.pick(PATHS);
  const scalar = () => typedValueOf(r, attribute) as string | number | boolean;
  const list = () => Array.from({ length: 1 + r.int(3) }, scalar);
  const bounds = (values: readonly number[]) => {
    const min = r.pick(values);
    const max = min + r.pick([0, 1, 2, 5]);
    const which = r.int(3);
    return which === 0 ? { min } : which === 1 ? { max } : { min, max };
  };
  const ops: Condition["op"][] =
    attribute.type === "LIST"
      ? ["EXISTS", "CONTAINS", "LENGTH"]
      : attribute.type === "STRING"
        ? ["EXISTS", "EQ", "IN", "NOT_IN", "LENGTH"]
        : attribute.type === "INTEGER" || attribute.type === "DECIMAL"
          ? ["EXISTS", "EQ", "IN", "NOT_IN", "RANGE"]
          : ["EXISTS", "EQ", "IN", "NOT_IN"];
  const op = r.pick(ops);
  const name = [...roles, attribute.name].join(".");
  const condition: Condition = (() => {
    switch (op) {
      case "EXISTS":
        return { attribute: name, op };
      case "EQ":
        return { attribute: name, op, value: scalar() };
      case "IN":
      case "NOT_IN":
        return { attribute: name, op, value: list() };
      case "RANGE":
        return { attribute: name, op, value: bounds(NUMBERS) };
      case "LENGTH":
        return { attribute: name, op, value: bounds([0, 1, 2, 3]) };
      case "CONTAINS":
        return { attribute: name, op, value: r.pick(STRINGS) };
    }
  })();
  return { roles, attribute, condition };
}

function ladderOf(r: Random): ResolvedGrade[] {
  return Array.from({ length: r.int(6) }, (_, g) => {
    const groups = Array.from({ length: r.int(4) }, () => {
      const group = Array.from({ length: r.int(5) }, () => conditionOf(r));
      // A repeated condition (judged once) and conditions other groups share.
      if (group.length > 0 && r.chance(0.2)) group.push(r.pick(group));
      return group;
    });
    if (groups.length > 0 && r.chance(0.2)) groups.push(r.pick(groups));
    return { id: `g${g}`, groups };
  });
}

/** The reference: the first grade one of whose groups holds by `allOf`, judged inline on each item. */
function referenceGrades(grades: readonly ResolvedGrade[], scope: SQL): SQL {
  const item: JudgedItem = { id: sql.raw("i.id"), attributes: sql.raw("i.attributes") };
  const grade =
    grades.length === 0
      ? sql`${UNGRADED}::text`
      : sql`(CASE ${sql.join(
          grades.map(
            (g) =>
              sql`WHEN ${
                g.groups.length === 0
                  ? sql`false`
                  : sql`(${sql.join(
                      g.groups.map((group) => allOf(group, item)),
                      sql` OR `,
                    )})`
              } THEN ${g.id}::text`,
          ),
          sql` `,
        )} ELSE ${UNGRADED}::text END)`;
  return sql`SELECT i.id, ${grade} AS grade FROM items.items i WHERE ${scope}`;
}

let h: Harness;
const dialect = new PgDialect();

async function graded(query: SQL): Promise<Map<string, string>> {
  const { sql: text, params } = dialect.sqlToQuery(query);
  const { rows } = await h.database.pool.query<{ id: string; grade: string }>(text, params);
  const byId = new Map(rows.map((row) => [row.id, row.grade]));
  expect(byId.size).toBe(rows.length); // one row per item
  return byId;
}

beforeAll(async () => {
  h = await openHarness();
  const r = random(SEED);
  const cards = Array.from({ length: ITEMS }, () => ({
    id: crypto.randomUUID(),
    attributes: attributesOf(r),
    deleted: r.chance(0.1),
  }));
  await h.database.pool.query(
    `INSERT INTO items.items (id, game_id, product_id, attributes, content_sha256, content_size_bytes, media_type,
                              grade, recommended, created_at, deleted_at)
     SELECT c.id, 'cards', 'card', c.attributes, repeat('a', 64), 1, 'image/png', 'UNGRADED', false, now(),
            CASE WHEN c.deleted THEN now() END
     FROM jsonb_to_recordset($1::jsonb) AS c(id uuid, attributes jsonb, deleted boolean)`,
    [JSON.stringify(cards)],
  );
  const links: { item_id: string; role: string; position: number; source_item_id: string }[] = [];
  for (const card of cards)
    for (const [role, p] of [
      ["lead", 0.6],
      ["alt", 0.3],
    ] as const) {
      if (!r.chance(p)) continue;
      links.push({ item_id: card.id, role, position: 0, source_item_id: r.pick(cards).id });
      // Two sources on a single role: the table allows it; any one of them may satisfy a group.
      if (r.chance(0.1)) links.push({ item_id: card.id, role, position: 1, source_item_id: r.pick(cards).id });
      // A source that was purged (no item row).
      if (r.chance(0.05)) links.push({ item_id: card.id, role, position: 2, source_item_id: crypto.randomUUID() });
    }
  await h.database.pool.query(
    `INSERT INTO items.item_sources (item_id, role, position, source_item_id)
     SELECT l.item_id, l.role, l.position, l.source_item_id
     FROM jsonb_to_recordset($1::jsonb) AS l(item_id uuid, role text, position int, source_item_id uuid)`,
    [JSON.stringify(links)],
  );
  await h.database.pool.query("ANALYZE items.items");
});

afterAll(() => h.close());

test(`gradedItems grades like the reference on ${LADDERS} random ladders (seed ${SEED})`, async () => {
  const r = random(SEED + 1);
  const scopes = [sql`i.product_id = 'card'`, sql`i.product_id = 'card' AND i.deleted_at IS NULL`];
  const seen = new Set<string>();
  for (let n = 0; n < LADDERS; n += 1) {
    const ladder = ladderOf(r);
    const scope = scopes[n % scopes.length] as SQL;
    const [expected, actual] = [await graded(referenceGrades(ladder, scope)), await graded(gradedItems(ladder, scope))];
    expect(actual, `ladder ${n} (seed ${SEED}): ${JSON.stringify(ladder)}`).toEqual(expected);
    for (const grade of expected.values()) seen.add(grade);
  }
  // The random ladders reach both outcomes: some grade and UNGRADED.
  expect(seen.has(UNGRADED)).toBe(true);
  expect(seen.size).toBeGreaterThan(3);
});
