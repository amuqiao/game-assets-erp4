// The condition compiler on PostgreSQL (ADR-0023 §3–§4): every attribute type × every op that applies, missing values,
// old items whose JSON type no longer matches the declaration (treated as missing, never an error), DECIMAL bounds,
// jsonb equality for numbers, LIST and ENUM, source paths; and grading / `matched` judged by the same compiler.

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { Condition } from "../../contract/index.ts";
import { asCli, create, GAME, type Harness, insertRaw, openHarness } from "./harness.ts";

let h: Harness;
let parts: ReturnType<Harness["parts"]>;
const ids = new Map<string, string>();
const names = new Map<string, string>();

beforeAll(async () => {
  h = await openHarness();
  parts = h.parts();
  await asCli(() => h.database.transaction((tx) => parts.service.syncGradeLadders(tx, { regrade: true })));
  await h.database.transaction(async (tx) => {
    type Link = { role: string; position: number; source_item_id: string };
    const add = async (name: string, attributes: Record<string, unknown>, product = "card", links: Link[] = []) => {
      const id = await insertRaw(parts, tx, product, { name, ...attributes }, links);
      ids.set(name, id);
      names.set(id, name);
      return id;
    };
    await add("a", { cost: 1, power: 1.5, foil: true, rarity: "N", note: "🐉🐉", tags: ["x", "y"], scores: [1, 2] });
    await add("b", { cost: 5, power: -1.5, foil: false, rarity: "SR", note: "abc", tags: ["y"], scores: [3] });
    await add("c", { cost: 10, power: 0.30000000000000004, rarity: "R", tags: [] });
    await add("d", {});
    // An old item: every value has the wrong JSON type for today's declaration.
    await add("e", { cost: "5", power: "1.5", foil: "true", rarity: 5, note: 12, tags: "x", scores: ["1"] });
    // INTEGER holding a non-integral number counts as missing; DECIMAL holding an integer is a DECIMAL.
    await add("f", { cost: 2.5, power: 2 });
    await add("h", { cost: 1 });
    const lead = (name: string) => [{ role: "lead", position: 0, source_item_id: ids.get(name) as string }];
    await add("deck-a", {}, "deck", lead("a"));
    await add("deck-b", {}, "deck", lead("b"));
    await add("deck-e", {}, "deck", lead("e"));
    await add("deck-none", {}, "deck");
    await add("box-a", {}, "box", [{ role: "core", position: 0, source_item_id: ids.get("deck-a") as string }]);
    await add("box-b", {}, "box", [{ role: "core", position: 0, source_item_id: ids.get("deck-b") as string }]);
  });
  // Stored as 1.0: jsonb compares numbers by value, so EQ 1 still matches.
  await h.database.pool.query(
    "UPDATE items.items SET attributes = jsonb_set(attributes, '{cost}', '1.0'::jsonb) WHERE id = $1",
    [ids.get("h")],
  );
});

afterAll(() => h.close());

async function matching(product: string, conditions: Condition[]): Promise<string[]> {
  const page = await h.database.transaction((tx) =>
    parts.useCases.search(tx, GAME, { product_id: product, conditions, page: 1, page_size: 200 }),
  );
  return page.items.map((item) => names.get(item.id) as string).sort();
}

describe("INTEGER (cost)", () => {
  test.each<[Condition, string[]]>([
    [{ attribute: "cost", op: "EXISTS" }, ["a", "b", "c", "h"]],
    [{ attribute: "cost", op: "EQ", value: 1 }, ["a", "h"]],
    [{ attribute: "cost", op: "EQ", value: 5 }, ["b"]],
    [{ attribute: "cost", op: "IN", value: [1, 5] }, ["a", "b", "h"]],
    [{ attribute: "cost", op: "NOT_IN", value: [1] }, ["b", "c"]],
    [{ attribute: "cost", op: "RANGE", value: { min: 5 } }, ["b", "c"]],
    [{ attribute: "cost", op: "RANGE", value: { max: 1 } }, ["a", "h"]],
    [{ attribute: "cost", op: "RANGE", value: { min: 1, max: 10 } }, ["a", "b", "c", "h"]],
    [{ attribute: "cost", op: "RANGE", value: { min: 1.5, max: 9.5 } }, ["b"]],
  ])("%j", async (condition, expected) => {
    expect(await matching("card", [condition])).toEqual(expected);
  });
});

describe("DECIMAL (power): inclusive bounds compared exactly", () => {
  test.each<[Condition, string[]]>([
    [{ attribute: "power", op: "EXISTS" }, ["a", "b", "c", "f"]],
    [{ attribute: "power", op: "EQ", value: 1.5 }, ["a"]],
    [{ attribute: "power", op: "EQ", value: 2 }, ["f"]],
    [{ attribute: "power", op: "IN", value: [2, -1.5] }, ["b", "f"]],
    [{ attribute: "power", op: "NOT_IN", value: [1.5] }, ["b", "c", "f"]],
    [{ attribute: "power", op: "RANGE", value: { min: -1.5, max: -1.5 } }, ["b"]],
    [{ attribute: "power", op: "RANGE", value: { max: 0.3 } }, ["b"]],
    [{ attribute: "power", op: "RANGE", value: { min: 0.30000000000000004 } }, ["a", "c", "f"]],
    [{ attribute: "power", op: "RANGE", value: { min: 1e-7, max: 1e300 } }, ["a", "c", "f"]],
  ])("%j", async (condition, expected) => {
    expect(await matching("card", [condition])).toEqual(expected);
  });
});

describe("BOOLEAN (foil)", () => {
  test.each<[Condition, string[]]>([
    [{ attribute: "foil", op: "EXISTS" }, ["a", "b"]],
    [{ attribute: "foil", op: "EQ", value: true }, ["a"]],
    [{ attribute: "foil", op: "EQ", value: false }, ["b"]],
    [{ attribute: "foil", op: "IN", value: [true, false] }, ["a", "b"]],
    [{ attribute: "foil", op: "NOT_IN", value: [true] }, ["b"]],
  ])("%j", async (condition, expected) => {
    expect(await matching("card", [condition])).toEqual(expected);
  });
});

describe("ENUM (rarity)", () => {
  test.each<[Condition, string[]]>([
    [{ attribute: "rarity", op: "EXISTS" }, ["a", "b", "c"]],
    [{ attribute: "rarity", op: "EQ", value: "SR" }, ["b"]],
    [{ attribute: "rarity", op: "IN", value: ["N", "R"] }, ["a", "c"]],
    [{ attribute: "rarity", op: "NOT_IN", value: ["N"] }, ["b", "c"]],
  ])("%j", async (condition, expected) => {
    expect(await matching("card", [condition])).toEqual(expected);
  });
});

describe("STRING (note): lengths in code points", () => {
  test.each<[Condition, string[]]>([
    [{ attribute: "note", op: "EXISTS" }, ["a", "b"]],
    [{ attribute: "note", op: "EQ", value: "abc" }, ["b"]],
    [{ attribute: "note", op: "IN", value: ["abc", "🐉🐉"] }, ["a", "b"]],
    [{ attribute: "note", op: "NOT_IN", value: ["abc"] }, ["a"]],
    [{ attribute: "note", op: "LENGTH", value: { max: 2 } }, ["a"]],
    [{ attribute: "note", op: "LENGTH", value: { min: 3 } }, ["b"]],
    [{ attribute: "name", op: "LENGTH", value: { min: 1, max: 1 } }, ["a", "b", "c", "d", "e", "f", "h"]],
  ])("%j", async (condition, expected) => {
    expect(await matching("card", [condition])).toEqual(expected);
  });
});

describe("LIST (tags of STRING, scores of INTEGER)", () => {
  test.each<[Condition, string[]]>([
    [{ attribute: "tags", op: "EXISTS" }, ["a", "b", "c"]],
    [{ attribute: "tags", op: "CONTAINS", value: "y" }, ["a", "b"]],
    [{ attribute: "tags", op: "CONTAINS", value: "x" }, ["a"]],
    [{ attribute: "tags", op: "LENGTH", value: { min: 1 } }, ["a", "b"]],
    [{ attribute: "tags", op: "LENGTH", value: { max: 0 } }, ["c"]],
    [{ attribute: "scores", op: "CONTAINS", value: 1 }, ["a"]],
    [{ attribute: "scores", op: "LENGTH", value: { min: 1, max: 1 } }, ["b", "e"]],
  ])("%j", async (condition, expected) => {
    expect(await matching("card", [condition])).toEqual(expected);
  });

  // EQ on a LIST is the whole list in order (jsonb equality), not containment: no subset, no reorder.
  test.each<[Condition, string[]]>([
    [{ attribute: "tags", op: "EQ", value: ["x", "y"] }, ["a"]],
    [{ attribute: "tags", op: "EQ", value: ["y", "x"] }, []],
    [{ attribute: "tags", op: "EQ", value: ["x"] }, []],
    [{ attribute: "tags", op: "EQ", value: ["y"] }, ["b"]],
    [{ attribute: "tags", op: "EQ", value: [] }, ["c"]],
    [{ attribute: "scores", op: "EQ", value: [1, 2] }, ["a"]],
    [{ attribute: "scores", op: "EQ", value: [2, 1] }, []],
    [{ attribute: "scores", op: "EQ", value: [3] }, ["b"]],
  ])("EQ %j", async (condition, expected) => {
    expect(await matching("card", [condition])).toEqual(expected);
  });
});

describe("conditions combine and follow source paths", () => {
  test("conditions in one list are AND", async () => {
    expect(
      await matching("card", [
        { attribute: "cost", op: "RANGE", value: { min: 1 } },
        { attribute: "foil", op: "EXISTS" },
      ]),
    ).toEqual(["a", "b"]);
  });

  test("a single-role path joins item_sources; a missing source or value satisfies nothing, NOT_IN included", async () => {
    expect(await matching("deck", [{ attribute: "lead.cost", op: "EQ", value: 1 }])).toEqual(["deck-a"]);
    expect(await matching("deck", [{ attribute: "lead.rarity", op: "NOT_IN", value: ["N"] }])).toEqual(["deck-b"]);
    expect(await matching("deck", [{ attribute: "lead.cost", op: "EXISTS" }])).toEqual(["deck-a", "deck-b"]);
    expect(
      await matching("deck", [
        { attribute: "lead.cost", op: "EQ", value: 1 },
        { attribute: "lead.foil", op: "EQ", value: true },
      ]),
    ).toEqual(["deck-a"]);
    expect(await matching("box", [{ attribute: "core.lead.cost", op: "EQ", value: 5 }])).toEqual(["box-b"]);
  });
});

describe("grading and matched use the same compiler", () => {
  test("a new item takes the first grade that holds; matched agrees with the stored grade", async () => {
    const created = await create(h, parts, "card", [
      { attributes: { name: "g-epic", rarity: "SR", cost: 9 } },
      { attributes: { name: "g-rare-cost", cost: 5 } },
      { attributes: { name: "g-rare-foil", foil: true, cost: 0 } },
      { attributes: { name: "g-none", cost: 1 } },
    ]);
    const rows = await h.database.transaction((tx) =>
      parts.useCases.search(tx, GAME, { id: created, page: 1, page_size: 200, sort: ["created_at"] }),
    );
    const grades = new Map(rows.items.map((r) => [r.title, r.grade]));
    expect(Object.fromEntries(grades)).toEqual({
      "g-epic": "epic",
      "g-rare-cost": "rare",
      "g-rare-foil": "rare",
      "g-none": "UNGRADED",
    });
    const snapshot = await h.database.transaction((tx) => parts.service.gradeLadderSnapshot(tx, GAME, "card"));
    const matched = await h.database.transaction((tx) =>
      parts.service.matchGrade(tx, { snapshot, target_grade: "rare", item_ids: created }),
    );
    expect(matched.map((m) => m.matched)).toEqual([false, true, true, false]);
    // A frozen snapshot judges by its own rules, whatever the row holds now.
    const frozen = {
      ...snapshot,
      grades: [
        { id: "cheap", title: "便宜", groups: [[{ attribute: "cost", op: "RANGE" as const, value: { max: 1 } }]] },
      ],
    };
    const cheap = await h.database.transaction((tx) =>
      parts.service.matchGrade(tx, { snapshot: frozen, target_grade: "cheap", item_ids: created }),
    );
    expect(cheap.map((m) => m.matched)).toEqual([false, false, true, true]);
  });

  test("EQ on a LIST judges the whole list in order in grading too", async () => {
    const created = await create(h, parts, "card", [
      { attributes: { name: "l-xy", cost: 1, tags: ["x", "y"] } },
      { attributes: { name: "l-yx", cost: 1, tags: ["y", "x"] } },
      { attributes: { name: "l-x", cost: 1, tags: ["x"] } },
    ]);
    const snapshot = await h.database.transaction((tx) => parts.service.gradeLadderSnapshot(tx, GAME, "card"));
    const frozen = {
      ...snapshot,
      grades: [{ id: "xy", title: "xy", groups: [[{ attribute: "tags", op: "EQ" as const, value: ["x", "y"] }]] }],
    };
    const judged = await h.database.transaction((tx) =>
      parts.service.matchGrade(tx, { snapshot: frozen, target_grade: "xy", item_ids: created }),
    );
    expect(judged.map((m) => m.matched)).toEqual([true, false, false]);
  });

  test("an old item of the wrong types is graded UNGRADED, not an error", async () => {
    const snapshot = await h.database.transaction((tx) => parts.service.gradeLadderSnapshot(tx, GAME, "card"));
    const [judged] = await h.database.transaction((tx) =>
      parts.service.matchGrade(tx, { snapshot, target_grade: "UNGRADED", item_ids: [ids.get("e") as string] }),
    );
    expect(judged).toEqual({ item_id: ids.get("e"), matched: true });
  });
});
