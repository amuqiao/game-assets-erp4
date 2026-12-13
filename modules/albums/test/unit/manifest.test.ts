// The pure part of applying a slot manifest (ADR-0042 §10): name rules, pairing (renames first, then by name) and the
// plan with its seven kinds of difference. The same functions answer `validate_only` and the real application.
import { expect, test } from "vitest";
import {
  deliveryNameIssues,
  type ExistingSlot,
  type IncomingSlot,
  isEmptyDiff,
  manifestNameIssues,
  pairSlots,
  planManifest,
  slotNameProblem,
} from "../../domain/manifest.ts";

let n = 0;
const newId = () => `id-${++n}`;

const existing = (name: string, extra: Partial<ExistingSlot> = {}, product = "skin", item: string | null = null) =>
  ({
    id: `s-${name}`,
    name,
    position: 0,
    spec: { h: 1 },
    state: "ACTIVE",
    title: null,
    brief: null,
    target: name,
    part: null,
    variant: 1,
    cell: { id: `c-${name}`, product_id: product, item_id: item },
    ...extra,
  }) satisfies ExistingSlot;

const incoming = (name: string, extra: Partial<IncomingSlot> = {}): IncomingSlot => ({
  name,
  product_id: "skin",
  target: name,
  part: null,
  variant: 1,
  spec: { h: 1 },
  ...extra,
});

const plan = (have: ExistingSlot[], want: IncomingSlot[], unmet: string[] = []) =>
  planManifest(have, pairSlots(have, want), new Set(unmet), newId);

test("slot names are one safe segment of at most 80 characters", () => {
  expect(slotNameProblem("car.body.2")).toBeNull();
  for (const bad of ["", "a/b", "a\\b", "a..b", "a\u0001b", "x".repeat(81)])
    expect(slotNameProblem(bad)).not.toBeNull();
  expect(slotNameProblem("车".repeat(80))).toBeNull();
});

test("names and renames: duplicates, a rename onto itself, one old name claimed twice, an old name still listed", () => {
  const issues = manifestNameIssues([
    { name: "a" },
    { name: "a" },
    { name: "b", renamed_from: "b" },
    { name: "c", renamed_from: "old" },
    { name: "d", renamed_from: "old" },
    { name: "e", renamed_from: "a" },
  ]);
  expect(issues.map((i) => [i.path.join("."), i.code])).toEqual([
    ["manifest.slots.1.name", "DUPLICATE"],
    ["manifest.slots.2.renamed_from", "NOT_ALLOWED"],
    ["manifest.slots.4.renamed_from", "DUPLICATE"],
    ["manifest.slots.5.renamed_from", "NOT_ALLOWED"],
  ]);
});

test("a first application adds every slot with one empty cell and nothing else", () => {
  const result = plan([], [incoming("a"), incoming("b", { title: "乙" })]);
  expect(result.diff.added.map((a) => a.name)).toEqual(["a", "b"]);
  expect(result.addedSlots.map((s) => [s.name, s.position, s.title])).toEqual([
    ["a", 0, null],
    ["b", 1, "乙"],
  ]);
  expect(result.addedCells).toHaveLength(2);
  expect(result.addedCells.every((c) => result.addedSlots.some((s) => s.id === c.slot_id))).toBe(true);
});

test("the same manifest again is an empty diff", () => {
  const have = [existing("a"), existing("b")];
  const result = plan(have, [incoming("a"), incoming("b")]);
  expect(isEmptyDiff(result.diff)).toBe(true);
  expect(result.updates).toEqual([]);
});

test("a changed spec, title or brief is an update that names its fields", () => {
  const result = plan([existing("a")], [incoming("a", { spec: { h: 2 }, title: "甲", brief: "说明" })]);
  expect(result.diff.updated).toEqual([{ name: "a", fields: ["spec", "title", "brief"] }]);
  expect(result.updates[0]).toMatchObject({ name: "a", spec: { h: 2 }, state: "ACTIVE", title: "甲" });
});

test("spec equality ignores key order", () => {
  const result = plan(
    [existing("a", { spec: { x: 1, y: { p: 1, q: 2 } } })],
    [incoming("a", { spec: { y: { q: 2, p: 1 }, x: 1 } })],
  );
  expect(isEmptyDiff(result.diff)).toBe(true);
});

test("a rename keeps the slot and is idempotent: once the old name is gone the new name just matches", () => {
  const first = plan([existing("old")], [incoming("new", { renamed_from: "old" })]);
  expect(first.diff.renamed).toEqual([{ from: "old", to: "new" }]);
  expect(first.updates[0]).toMatchObject({ id: "s-old", name: "new" });
  expect(first.addedSlots).toEqual([]);
  const again = plan([existing("new", { id: "s-old" })], [incoming("new", { renamed_from: "old" })]);
  expect(isEmptyDiff(again.diff)).toBe(true);
});

test("a slot the manifest no longer lists turns STALE and keeps its cell; listed again it is revived", () => {
  const gone = plan([existing("a"), existing("b")], [incoming("a")]);
  expect(gone.diff.stale).toEqual([{ name: "b" }]);
  expect(gone.updates).toEqual([expect.objectContaining({ id: "s-b", state: "STALE" })]);
  expect(gone.removedCellIds).toEqual([]);
  // A stale slot that stays absent is no new difference.
  expect(isEmptyDiff(plan([existing("a"), existing("b", { state: "STALE" })], [incoming("a")]).diff)).toBe(true);
  const back = plan([existing("b", { state: "STALE" })], [incoming("b")]);
  expect(back.diff.revived).toEqual([{ name: "b" }]);
  expect(back.updates[0]).toMatchObject({ state: "ACTIVE" });
});

test("a changed product moves the old cell out with its item and adds an empty cell of the new product", () => {
  const have = [existing("a", {}, "skin", "item-1")];
  const result = plan(have, [incoming("a", { product_id: "ui" })]);
  expect(result.diff.product_changed).toEqual([
    { name: "a", from_product_id: "skin", to_product_id: "ui", removed_item_id: "item-1" },
  ]);
  expect(result.removedCellIds).toEqual(["c-a"]);
  expect(result.addedCells).toEqual([expect.objectContaining({ slot_id: "s-a", product_id: "ui" })]);
  expect(result.addedSlots).toEqual([]);
});

test("an item that no longer meets the new conditions is listed as a conflict and never moved out", () => {
  const have = [existing("a", {}, "skin", "item-1"), existing("b", {}, "skin", "item-2")];
  const result = plan(have, [incoming("a", { spec: { h: 9 } }), incoming("b")], ["c-a"]);
  expect(result.diff.conflicts).toEqual([{ name: "a", cell_id: "c-a", item_id: "item-1" }]);
  expect(result.removedCellIds).toEqual([]);
});

test("a rename together with a spec change is a rename plus an update", () => {
  const result = plan([existing("old")], [incoming("new", { renamed_from: "old", spec: { h: 3 } })]);
  expect(result.diff.renamed).toHaveLength(1);
  // The target follows the name when the manifest does not give one, so it changes with the rename.
  expect(result.diff.updated).toEqual([{ name: "new", fields: ["spec", "target"] }]);
});

test("target, part and variant are fields of their own: a change is a field-level update with the final values", () => {
  const have = [existing("car.body.doorl", { target: "car.body", part: "doorL" })];
  const same = plan(have, [incoming("car.body.doorl", { target: "car.body", part: "doorL" })]);
  expect(isEmptyDiff(same.diff)).toBe(true);
  const changed = plan(have, [incoming("car.body.doorl", { target: "car.door", part: null, variant: 2 })]);
  expect(changed.diff.updated).toEqual([{ name: "car.body.doorl", fields: ["target", "part", "variant"] }]);
  expect(changed.updates[0]).toMatchObject({ target: "car.door", part: null, variant: 2 });
  const added = plan([], [incoming("car.body.doorl", { target: "car.body", part: "doorL" })]);
  expect(added.addedSlots[0]).toMatchObject({ target: "car.body", part: "doorL", variant: 1 });
});

test("names of a manifest slot's target and part follow the slot name rule", () => {
  const issues = manifestNameIssues([
    { name: "a", target: "x/y", part: "p..q" },
    { name: "b", target: "t", part: null },
  ]);
  expect(issues.map((i) => [i.path.join("."), i.code])).toEqual([
    ["manifest.slots.0.target", "NOT_ALLOWED"],
    ["manifest.slots.0.part", "NOT_ALLOWED"],
  ]);
});

test("delivery keys: lower-case charset and unique ignoring case", () => {
  const issues = deliveryNameIssues(["car.body", "Car.Body", "a b", "ok_1-2"], (i) => ["slots", i, "name"]);
  expect(issues.map((i) => [i.path.join("."), i.code])).toEqual([
    ["slots.1.name", "NOT_ALLOWED"],
    ["slots.1.name", "DUPLICATE"],
    ["slots.2.name", "NOT_ALLOWED"],
  ]);
});
