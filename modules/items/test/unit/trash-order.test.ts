// The run order of an item batch (ADR-0020 §1, §3): restore sources first, delete and purge derived first; only links
// within the batch count, ties keep the request order.
import { describe, expect, test } from "vitest";
import { derivedFirst, sourcesFirst } from "../../domain/trash-order.ts";

const link = (item_id: string, source_item_id: string) => ({ item_id, source_item_id });

describe("sourcesFirst", () => {
  test("a chain runs from its top source down, whatever the request order", () => {
    // c made from b, b made from a.
    expect(sourcesFirst(["c", "a", "b"], [link("c", "b"), link("b", "a")])).toEqual(["a", "b", "c"]);
  });

  test("unrelated items keep the request order; links to items outside the batch are ignored", () => {
    expect(sourcesFirst(["x", "d", "y"], [link("d", "outside"), link("outside", "x")])).toEqual(["x", "d", "y"]);
  });

  test("a many-role item waits for all its sources in the batch; repeated links count once", () => {
    const links = [link("m", "s1"), link("m", "s2"), link("m", "s2")];
    expect(sourcesFirst(["m", "s2", "s1"], links)).toEqual(["s2", "s1", "m"]);
  });

  test("a cycle is a broken store, not an order", () => {
    expect(() => sourcesFirst(["a", "b"], [link("a", "b"), link("b", "a")])).toThrow(/cycle/);
  });
});

describe("derivedFirst", () => {
  test("derived items run before their sources, ties in request order", () => {
    expect(derivedFirst(["a", "b", "c", "z"], [link("c", "b"), link("b", "a")])).toEqual(["c", "b", "a", "z"]);
  });
});
