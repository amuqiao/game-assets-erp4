// The read-time diff adapter over microdiff (ADR-0021 §3): JSON Pointer paths with RFC 6901 escapes, arrays compared
// as a whole, type changes, creations and deletions.
import { expect, test } from "vitest";
import { auditChanges, jsonPointerOf } from "../../domain/changes.ts";

test("a changed field is one change at its pointer; equal fields are not listed", () => {
  expect(auditChanges({ name: "a", cost: 1 }, { name: "b", cost: 1 })).toEqual([
    { path: "/name", before: "a", after: "b" },
  ]);
  expect(auditChanges({ name: "a" }, { name: "a" })).toEqual([]);
});

test("nested objects give the deepest changed path", () => {
  expect(auditChanges({ attrs: { cost: 1, rarity: "N" } }, { attrs: { cost: 2, rarity: "N" } })).toEqual([
    { path: "/attrs/cost", before: 1, after: 2 },
  ]);
});

test("arrays are compared as a whole: one change carrying both arrays, never per index", () => {
  expect(auditChanges({ tags: ["a", "b", "c"] }, { tags: ["a", "x", "c", "d"] })).toEqual([
    { path: "/tags", before: ["a", "b", "c"], after: ["a", "x", "c", "d"] },
  ]);
  // Objects inside arrays too: the change stops at the array.
  expect(auditChanges({ slots: [{ id: 1, item: "p" }] }, { slots: [{ id: 1, item: "q" }] })).toEqual([
    { path: "/slots", before: [{ id: 1, item: "p" }], after: [{ id: 1, item: "q" }] },
  ]);
  expect(auditChanges({ tags: ["a"] }, { tags: ["a"] })).toEqual([]);
});

test("pointer segments escape ~ as ~0 and / as ~1, in that order (RFC 6901 §3)", () => {
  expect(jsonPointerOf(["a/b", "c~d", "~1"])).toBe("/a~1b/c~0d/~01");
  expect(auditChanges({ "size/px": 1, "x~y": { "1/2": "a" } }, { "size/px": 2, "x~y": { "1/2": "b" } })).toEqual([
    { path: "/size~1px", before: 1, after: 2 },
    { path: "/x~0y/1~12", before: "a", after: "b" },
  ]);
});

test("a type change is one change of the whole value (object ↔ array ↔ primitive ↔ null)", () => {
  expect(auditChanges({ v: { a: 1 } }, { v: [1] })).toEqual([{ path: "/v", before: { a: 1 }, after: [1] }]);
  expect(auditChanges({ v: [1] }, { v: "1" })).toEqual([{ path: "/v", before: [1], after: "1" }]);
  expect(auditChanges({ v: 1 }, { v: "1" })).toEqual([{ path: "/v", before: 1, after: "1" }]);
  expect(auditChanges({ v: null }, { v: { a: 1 } })).toEqual([{ path: "/v", before: null, after: { a: 1 } }]);
});

test("creations and deletions: the missing side reads as null, per top-level field", () => {
  expect(auditChanges(null, { name: "a", tags: ["x"] })).toEqual([
    { path: "/name", before: null, after: "a" },
    { path: "/tags", before: null, after: ["x"] },
  ]);
  expect(auditChanges({ name: "a" }, null)).toEqual([{ path: "/name", before: "a", after: null }]);
  expect(auditChanges({ a: 1 }, { b: 2 })).toEqual([
    { path: "/a", before: 1, after: null },
    { path: "/b", before: null, after: 2 },
  ]);
  expect(auditChanges(null, null)).toEqual([]);
});
