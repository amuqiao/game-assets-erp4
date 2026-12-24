// Pure rules of production (ADR-0025, ADR-0015 §7): references in parameters, ranking and recommendation, a batch's
// selection and `unavailable`, input bindings and their positions.
import { compositeInputRoles, definePreference, itemRef, jsonSchemaOf, z } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { bindings, boundId, sourcesOf } from "../../domain/inputs.ts";
import { rank } from "../../domain/ranking.ts";
import { plannedRefs, refsIn } from "../../domain/refs.ts";
import { select, splitAvailable } from "../../domain/selection.ts";

describe("refsIn", () => {
  const declaration = z.strictObject({
    lead: itemRef("card").optional(),
    extra: z.array(itemRef("card")),
    nested: z.strictObject({ art: itemRef("art").nullable() }),
    name: z.string(),
  });
  const schema = jsonSchemaOf(declaration, "input");

  test("composites read only directly bound items and snapshot ids before running", () => {
    const params = { lead: "a", name: "b", extra: ["c"], nested: { art: "d" } };
    const roles = bindings(compositeInputRoles(declaration), params);
    params.lead = "other";
    expect(boundId(roles, "lead", undefined)).toBe("a");
    for (const name of ["extra", "nested", "name"]) expect(() => boundId(roles, name, undefined)).toThrow();
  });
  test("planned item references keep their input roles and point to the actual source rows", () => {
    const seed = { lead: "a", extra: [], name: "row" };
    const batch = { entries: [seed, seed] };
    const source = { "x-preflight": { rows: "entries" }, properties: { entries: { items: schema } } };
    expect(plannedRefs(source, batch, schema, batch.entries).map((r) => [r.key, r.pointer])).toEqual([
      ["lead", "/entries/0/lead"],
      ["lead", "/entries/1/lead"],
    ]);
    expect(plannedRefs(source, batch, schema, [{ ...seed, lead: "derived" }])[0]?.pointer).toBe("");
  });

  test("finds every x-ref value with its top-level key and pointer, skipping plain strings and absent values", () => {
    expect(refsIn(schema, { extra: ["c1", "c2"], nested: { art: "a1" }, name: "c9" })).toEqual([
      { key: "extra", kind: "ITEM", product: "card", id: "c1", pointer: "/extra/0" },
      { key: "extra", kind: "ITEM", product: "card", id: "c2", pointer: "/extra/1" },
      { key: "nested", kind: "ITEM", product: "art", id: "a1", pointer: "/nested/art" },
    ]);
    expect(refsIn(schema, { lead: "l", extra: [], nested: { art: null }, name: "x" })).toEqual([
      { key: "lead", kind: "ITEM", product: "card", id: "l", pointer: "/lead" },
    ]);
  });
});

describe("rank", () => {
  const byPower = definePreference({
    id: "power",
    title: "战力",
    description: "",
    rank: (cs) => [...cs].sort((a, b) => Number(b.attributes.power) - Number(a.attributes.power)).map((c) => c.index),
  });
  const candidates = [0, 1, 2].map((index) => ({ index, attributes: { power: [5, 9, 7][index] as number } }));

  test("orders by the preference and recommends the first `recommend`", () => {
    expect(rank(candidates, byPower, 2)).toEqual([
      { index: 1, rank: 1, recommended: true },
      { index: 2, rank: 2, recommended: true },
      { index: 0, rank: 3, recommended: false },
    ]);
  });

  test("without a preference keeps the production's order; recommend 0 recommends nothing", () => {
    expect(rank(candidates, undefined, 0).map((r) => [r.index, r.recommended])).toEqual([
      [0, false],
      [1, false],
      [2, false],
    ]);
  });

  test("a preference that drops or repeats an index is refused", () => {
    const broken = definePreference({ ...byPower, id: "broken", rank: () => [0, 0, 1] });
    expect(() => rank(candidates, broken, 1)).toThrow(/broken returned \[0, 0, 1\]/);
  });
});

describe("batch selection", () => {
  const entries = [
    {
      index: 1,
      items: [
        { item_id: "b2", rank: 2, matched: true },
        { item_id: "b1", rank: 1, matched: false },
      ],
    },
    { index: 0, items: [{ item_id: "a1", rank: 1, matched: true }] },
  ];

  test("ALL takes every item in plan order then rank; MATCHED only matched === true", () => {
    expect(select(entries, "ALL")).toEqual(["a1", "b1", "b2"]);
    expect(select(entries, "MATCHED")).toEqual(["a1", "b2"]);
    expect(select([{ index: 0, items: [{ item_id: "x", rank: 1, matched: null }] }], "MATCHED")).toEqual([]);
  });

  test("deleted selected items become unavailable, the rest keep their order", () => {
    expect(splitAvailable(["a1", "b1", "b2"], new Set(["a1", "b2"]))).toEqual({
      available: ["a1", "b2"],
      unavailable: ["b1"],
    });
  });
});

describe("input bindings", () => {
  const roles = [
    { role: "lead", many: false },
    { role: "extra", many: true },
    { role: "art", many: false },
  ];

  test("single roles bind at position null, many-roles in parameter order; unbound roles bind nothing", () => {
    const bound = bindings(roles, { lead: "l", extra: ["e1", "e2"] });
    expect(sourcesOf(bound)).toEqual([
      { role: "lead", position: null, item_id: "l" },
      { role: "extra", position: 0, item_id: "e1" },
      { role: "extra", position: 1, item_id: "e2" },
    ]);
    expect(boundId(bound, "art", undefined)).toBeUndefined();
    expect(boundId(bound, "extra", 1)).toBe("e2");
    expect(boundId(bound, "extra", 2)).toBeUndefined();
  });

  test("an undeclared role, an index on a single role or none on a many-role is a game bug", () => {
    const bound = bindings(roles, { lead: "l", extra: ["e1"] });
    expect(() => boundId(bound, "nope", undefined)).toThrow(/not an input role/);
    expect(() => boundId(bound, "lead", 1)).toThrow(/takes no index/);
    expect(() => boundId(bound, "extra", undefined)).toThrow(/give an index/);
  });
});
