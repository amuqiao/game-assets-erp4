// The unified trash's pure rules (ADR-0020 §2–§3): kinds in `restoreAfter` order, a batch's run order (kinds, then the
// kind's own order, then the request), and T1's merged page.
import { describe, expect, test } from "vitest";
import { mergePage, restoreOrder, runOrder } from "../../domain/order.ts";

describe("restoreOrder", () => {
  test("a kind runs after the kinds it restores after, whatever the registration order", () => {
    const kinds = [
      { kind: "ALBUM", restoreAfter: ["ITEM"] },
      { kind: "ITEM", restoreAfter: [] },
    ];
    expect(restoreOrder(kinds).map((k) => k.kind)).toEqual(["ITEM", "ALBUM"]);
  });

  test("names of unregistered kinds are ignored; a cycle throws", () => {
    expect(restoreOrder([{ kind: "A", restoreAfter: ["GONE"] }]).map((k) => k.kind)).toEqual(["A"]);
    expect(() =>
      restoreOrder([
        { kind: "A", restoreAfter: ["B"] },
        { kind: "B", restoreAfter: ["A"] },
      ]),
    ).toThrow(/cycle/);
  });
});

describe("runOrder", () => {
  const entries = [
    { kind: "ALBUM", id: "al1" },
    { kind: "ITEM", id: "derived" },
    { kind: "ITEM", id: "unknown" },
    { kind: "ITEM", id: "source" },
    { kind: "ALBUM", id: "al2" },
  ];
  const ranked = new Map([
    ["ITEM", ["source", "derived"]],
    ["ALBUM", ["al1", "al2"]],
  ]);

  test("restore: items before albums, within items the kind's order, unranked ids last", () => {
    expect(runOrder(entries, ["ITEM", "ALBUM"], ranked).map((i) => entries[i]?.id)).toEqual([
      "source",
      "derived",
      "unknown",
      "al1",
      "al2",
    ]);
  });

  test("purge: the kinds reversed (the kind's own order is already derived first)", () => {
    const purge = new Map([
      ["ITEM", ["derived", "source"]],
      ["ALBUM", ["al1", "al2"]],
    ]);
    expect(runOrder(entries, ["ALBUM", "ITEM"], purge).map((i) => entries[i]?.id)).toEqual([
      "al1",
      "al2",
      "derived",
      "source",
      "unknown",
    ]);
  });

  test("a repeated entry runs twice, in request order (the second fails on its own)", () => {
    const twice = [
      { kind: "ITEM", id: "a" },
      { kind: "ITEM", id: "a" },
    ];
    expect(runOrder(twice, ["ITEM"], new Map([["ITEM", ["a"]]]))).toEqual([0, 1]);
  });
});

describe("mergePage", () => {
  const at = (minute: number) => new Date(Date.UTC(2026, 10, 29, 12, minute));
  const items = [
    { kind: "ITEM", id: "i3", deleted_at: at(30) },
    { kind: "ITEM", id: "i2", deleted_at: at(20) },
    { kind: "ITEM", id: "i1", deleted_at: at(10) },
  ];
  const albums = [
    { kind: "ALBUM", id: "a2", deleted_at: at(25) },
    { kind: "ALBUM", id: "a1", deleted_at: at(10) },
  ];

  test("newest first by default: pages slice the merge of every kind's first page × page_size", () => {
    expect(mergePage([items, albums], "-deleted_at", 1, 2).map((e) => e.id)).toEqual(["i3", "a2"]);
    expect(mergePage([items, albums], "-deleted_at", 2, 2).map((e) => e.id)).toEqual(["i2", "i1"]);
    expect(mergePage([items, albums], "-deleted_at", 3, 2).map((e) => e.id)).toEqual(["a1"]);
  });

  test("oldest first; equal times tie by id in the same direction", () => {
    const ascending = (list: typeof items) => [...list].reverse();
    expect(mergePage([ascending(items), ascending(albums)], "deleted_at", 1, 3).map((e) => e.id)).toEqual([
      "a1",
      "i1",
      "i2",
    ]);
  });
});
