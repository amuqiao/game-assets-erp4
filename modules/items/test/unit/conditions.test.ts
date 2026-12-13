// Conditions (ADR-0023 §3): path resolution through single source roles, op applicability by type, value fit, and the
// field error codes of ADR-0040 §2.3.
import { describe, expect, test } from "vitest";
import {
  type Condition,
  checkSortAttribute,
  resolveConditions,
  resolveGrades,
  resolvePath,
} from "../../domain/conditions.ts";
import { box, card, catalog, deck } from "../fixtures/specs.ts";

const issues = (product: typeof card, conditions: Condition[]) => {
  const check = resolveConditions(catalog, product, conditions);
  return check.ok ? [] : check.issues.map((i) => [i.path.join("/"), i.code]);
};

describe("resolvePath", () => {
  test("an own attribute, or one through single roles up to 4 levels", () => {
    expect(resolvePath(catalog, card, "cost")).toMatchObject({ ok: true, roles: [], attribute: { name: "cost" } });
    expect(resolvePath(catalog, deck, "lead.rarity")).toMatchObject({
      ok: true,
      roles: ["lead"],
      attribute: { name: "rarity" },
    });
    expect(resolvePath(catalog, box, "core.lead.cost")).toMatchObject({ ok: true, roles: ["core", "lead"] });
  });

  test("unknown roles and attributes, many-roles and paths deeper than 4 levels are refused", () => {
    expect(resolvePath(catalog, card, "color")).toMatchObject({ ok: false, issue: { code: "UNKNOWN_ATTRIBUTE" } });
    expect(resolvePath(catalog, deck, "hero.cost")).toMatchObject({ ok: false, issue: { code: "UNKNOWN_ATTRIBUTE" } });
    expect(resolvePath(catalog, deck, "lead.color")).toMatchObject({
      ok: false,
      issue: { code: "UNKNOWN_ATTRIBUTE" },
    });
    expect(resolvePath(catalog, deck, "extra.cost")).toMatchObject({ ok: false, issue: { code: "NOT_ALLOWED" } });
    expect(resolvePath(catalog, box, "a.b.c.d.e")).toMatchObject({ ok: false, issue: { code: "NOT_ALLOWED" } });
  });
});

describe("resolveConditions", () => {
  test("each op applies to its types only", () => {
    const allowed: Condition[] = [
      { attribute: "name", op: "EXISTS" },
      { attribute: "tags", op: "EXISTS" },
      { attribute: "name", op: "EQ", value: "a" },
      { attribute: "foil", op: "EQ", value: true },
      { attribute: "cost", op: "IN", value: [1, 2] },
      { attribute: "rarity", op: "NOT_IN", value: ["N"] },
      { attribute: "power", op: "RANGE", value: { min: 0.5 } },
      { attribute: "cost", op: "RANGE", value: { max: 3 } },
      { attribute: "tags", op: "CONTAINS", value: "a" },
      { attribute: "tags", op: "LENGTH", value: { min: 1 } },
      { attribute: "name", op: "LENGTH", value: { max: 2 } },
    ];
    expect(issues(card, allowed)).toEqual([]);
    expect(
      issues(card, [
        { attribute: "name", op: "CONTAINS", value: "a" },
        { attribute: "name", op: "RANGE", value: { min: 1 } },
        { attribute: "foil", op: "RANGE", value: { min: 1 } },
        { attribute: "cost", op: "CONTAINS", value: 1 },
        { attribute: "cost", op: "LENGTH", value: { min: 1 } },
        { attribute: "tags", op: "IN", value: ["a"] },
      ]),
    ).toEqual([
      ["0/op", "NOT_ALLOWED"],
      ["1/op", "NOT_ALLOWED"],
      ["2/op", "NOT_ALLOWED"],
      ["3/op", "NOT_ALLOWED"],
      ["4/op", "NOT_ALLOWED"],
      ["5/op", "NOT_ALLOWED"],
    ]);
  });

  test("EQ on a LIST takes the whole list, its elements fitting the item type; a list for a scalar is refused", () => {
    expect(
      issues(card, [
        { attribute: "tags", op: "EQ", value: ["a", "b"] },
        { attribute: "tags", op: "EQ", value: [] },
      ]),
    ).toEqual([]);
    expect(
      issues(card, [
        { attribute: "tags", op: "EQ", value: "a" },
        { attribute: "tags", op: "EQ", value: ["a", 1] },
        { attribute: "cost", op: "EQ", value: [1] },
      ]),
    ).toEqual([
      ["0/value", "TYPE_MISMATCH"],
      ["1/value/1", "TYPE_MISMATCH"],
      ["2/value", "TYPE_MISMATCH"],
    ]);
  });

  test("values must fit the attribute's type; enum values must be declared", () => {
    expect(
      issues(card, [
        { attribute: "cost", op: "EQ", value: "3" },
        { attribute: "cost", op: "EQ", value: 1.5 },
        { attribute: "power", op: "IN", value: [1, "x"] },
        { attribute: "rarity", op: "EQ", value: "UR" },
        { attribute: "foil", op: "NOT_IN", value: [1] },
        { attribute: "tags", op: "CONTAINS", value: 3 },
      ]),
    ).toEqual([
      ["0/value", "TYPE_MISMATCH"],
      ["1/value", "TYPE_MISMATCH"],
      ["2/value/1", "TYPE_MISMATCH"],
      ["3/value", "NOT_ALLOWED"],
      ["4/value/0", "TYPE_MISMATCH"],
      ["5/value", "TYPE_MISMATCH"],
    ]);
  });

  test("path problems land on /attribute; resolved conditions keep their roles", () => {
    expect(issues(deck, [{ attribute: "extra.cost", op: "EXISTS" }])).toEqual([["0/attribute", "NOT_ALLOWED"]]);
    const check = resolveConditions(catalog, deck, [{ attribute: "lead.cost", op: "EQ", value: 1 }]);
    expect(check).toMatchObject({ ok: true, resolved: [{ roles: ["lead"], attribute: { name: "cost" } }] });
  });

  test("a stored ladder that no longer fits the declarations is a configuration error", () => {
    expect(() =>
      resolveGrades(catalog, card, [{ id: "top", groups: [[{ attribute: "gone", op: "EXISTS" }]] }]),
    ).toThrow(/no longer fits/);
  });
});

describe("checkSortAttribute", () => {
  test("a scalar attribute of the product itself", () => {
    expect(checkSortAttribute(card, "power")).toMatchObject({ ok: true, attribute: { name: "power" } });
    expect(checkSortAttribute(card, "tags")).toMatchObject({ ok: false, issue: { code: "NOT_ALLOWED" } });
    expect(checkSortAttribute(card, "color")).toMatchObject({ ok: false, issue: { code: "UNKNOWN_ATTRIBUTE" } });
  });
});
