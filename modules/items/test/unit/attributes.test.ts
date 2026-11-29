// Attribute values against the declaration (ADR-0023 §1): types, constraints, required, unknown names, no JSON null.
import { describe, expect, test } from "vitest";
import { checkAttributes, textLength } from "../../domain/attributes.ts";
import { card } from "../fixtures/specs.ts";

const codes = (input: Record<string, unknown>) =>
  checkAttributes(card, input).issues.map((i) => [i.path.join("/"), i.code]);

describe("checkAttributes", () => {
  test("keeps exactly the given declared values; optional attributes without a value have no key", () => {
    const checked = checkAttributes(card, { name: "火龙", cost: 3, tags: ["a"] });
    expect(checked.issues).toEqual([]);
    expect(checked.values).toEqual({ name: "火龙", cost: 3, tags: ["a"] });
    expect(Object.keys(checked.values)).not.toContain("power");
  });

  test("required, unknown and null are refused", () => {
    expect(codes({ cost: 1, color: "red", power: null })).toEqual([
      ["color", "UNKNOWN_ATTRIBUTE"],
      ["name", "REQUIRED"],
      ["power", "TYPE_MISMATCH"],
    ]);
  });

  test("each type takes only its JSON shape", () => {
    expect(codes({ name: 1, cost: 1.5, power: Number.POSITIVE_INFINITY, foil: "yes", rarity: 2, tags: "a" })).toEqual([
      ["name", "TYPE_MISMATCH"],
      ["cost", "TYPE_MISMATCH"],
      ["power", "TYPE_MISMATCH"],
      ["foil", "TYPE_MISMATCH"],
      ["rarity", "TYPE_MISMATCH"],
      ["tags", "TYPE_MISMATCH"],
    ]);
    expect(codes({ name: "a", cost: 2 ** 53 })).toEqual([["cost", "TYPE_MISMATCH"]]);
  });

  test("constraints: bounds inclusive, lengths in code points, enum values, list size and elements", () => {
    expect(codes({ name: "a", cost: 0, power: -1.5 })).toEqual([]);
    expect(codes({ name: "a", cost: 11, power: -1.6 })).toEqual([
      ["cost", "OUT_OF_RANGE"],
      ["power", "OUT_OF_RANGE"],
    ]);
    // Four emoji are four code points (eight UTF-16 units): within max_length 4.
    expect(codes({ name: "🐉🐉🐉🐉", cost: 1 })).toEqual([]);
    expect(codes({ name: "abcde", cost: 1 })).toEqual([["name", "TOO_LONG"]]);
    expect(codes({ name: "a", cost: 1, rarity: "UR" })).toEqual([["rarity", "NOT_ALLOWED"]]);
    expect(codes({ name: "a", cost: 1, tags: [] })).toEqual([["tags", "TOO_SHORT"]]);
    expect(codes({ name: "a", cost: 1, tags: ["a", "b", "c", "d"] })).toEqual([["tags", "TOO_LONG"]]);
    expect(codes({ name: "a", cost: 1, tags: ["ok", "long", 3] })).toEqual([
      ["tags/1", "TOO_LONG"],
      ["tags/2", "TYPE_MISMATCH"],
    ]);
  });

  test("textLength counts code points", () => {
    expect(textLength("🐉a")).toBe(2);
    expect("🐉a".length).toBe(3);
  });
});
