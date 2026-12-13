// Allocation rules (ADR-0026 §3) without a database: targets, `recommended_first`, the check of an allocator's
// output (exactly one per target), the normalisation into the plan (EMPTY_ONLY / ALL × candidates or not × the cell's
// item moved away), the whole-album uniqueness after applying, the read volume and the default allocator rule.
import { defineGame, defineProduct, type GameDeclaration } from "@erp4/sdk";
import { expect, test } from "vitest";
import { defaultAllocator, recommendedFirstAllocator } from "../../application/operators.ts";
import {
  type Assignment,
  duplicatesAfter,
  type GroupedCell,
  isEligible,
  matchNameOf,
  namedKey,
  normalizePlan,
  outputProblems,
  type PlanCell,
  readVolume,
  recommendedFirst,
  recommendedFirstGrouped,
} from "../../domain/allocation.ts";

const cell = (id: string, item: string | null, product = "card"): PlanCell => ({
  cell_id: id,
  product_id: product,
  item_id: item,
});
const give = (cell_id: string, item_id: string): Assignment => ({ cell_id, item_id, empty_reason: null });
const none = (cell_id: string): Assignment => ({
  cell_id,
  item_id: null,
  empty_reason: { code: "NO_CANDIDATE", message: "没有候选" },
});

test("eligible: a declared product's cell, and under EMPTY_ONLY only an empty one", () => {
  const active = (p: string) => p !== "gone";
  expect(isEligible(cell("a", null), "EMPTY_ONLY", active)).toBe(true);
  expect(isEligible(cell("a", "x"), "EMPTY_ONLY", active)).toBe(false);
  expect(isEligible(cell("a", "x"), "ALL", active)).toBe(true);
  expect(isEligible(cell("a", null, "gone"), "ALL", active)).toBe(false);
});

test("recommended_first: recommended, then newest, then id; held items of other cells are never used", () => {
  const candidates = [
    { item_id: "old", product: "card", recommended: false, created_at: "2026-01-01T00:00:00.000Z" },
    { item_id: "new", product: "card", recommended: false, created_at: "2026-02-01T00:00:00.000Z" },
    { item_id: "rec", product: "card", recommended: true, created_at: "2025-01-01T00:00:00.000Z" },
    { item_id: "held", product: "card", recommended: true, created_at: "2027-01-01T00:00:00.000Z" },
  ];
  const cells = [
    { ...cell("c1", null), target: true },
    { ...cell("c2", "held"), target: false },
    { ...cell("c3", null), target: true },
    { ...cell("c4", null), target: true },
    { ...cell("c5", null), target: true },
  ];
  expect(recommendedFirst(cells, candidates)).toEqual([
    give("c1", "rec"),
    give("c3", "new"),
    give("c4", "old"),
    { cell_id: "c5", item_id: null, empty_reason: { code: "NO_CANDIDATE", message: "没有可用的 card 候选件" } },
  ]);
});

test("the platform allocator adapts the SDK input (products = [] covers every product)", () => {
  expect(recommendedFirstAllocator.products).toEqual([]);
  const output = recommendedFirstAllocator.allocate({
    mode: "EMPTY_ONLY",
    slots: [
      {
        slot_id: "s",
        name: "s",
        conditions: [],
        cells: [{ cell_id: "c1", product: "deck", item_id: null, target: true }],
      },
    ],
    candidates: [
      {
        item_id: "d1",
        product: "deck",
        attributes: {},
        grade: "g",
        recommended: false,
        created_at: "2026-01-01T00:00:00.000Z",
      },
    ],
  });
  expect(output.assignments).toEqual([give("c1", "d1")]);
});

test("output check: every way of breaking 'exactly one per target' is listed", () => {
  const cells = [cell("t1", null), cell("t2", null), cell("t3", null), cell("n1", "kept"), cell("d1", null, "deck")];
  const targets = new Set(["t1", "t2", "t3", "d1"]);
  const candidates = new Map([
    ["a", "card"],
    ["b", "card"],
    ["dk", "deck"],
  ]);
  expect(
    outputProblems(cells, targets, candidates, [give("t1", "a"), none("t2"), none("t3"), give("d1", "dk")]),
  ).toEqual([]);
  expect(
    outputProblems(cells, targets, candidates, [
      give("t1", "a"),
      give("t1", "b"),
      give("n1", "b"),
      give("zz", "a"),
      give("t2", "nope"),
      { cell_id: "t3", item_id: null, empty_reason: null },
      give("d1", "a"),
    ]),
  ).toEqual([
    "格 t1 出现了两次",
    "格 n1 不是本次的目标格",
    "件 b 分给了两格",
    "格 zz 不在册里",
    "件 a 分给了两格",
    "件 nope 不在候选里",
    "格 t3 留空却没有原因",
    "件 a 是 card，格 d1 要 deck",
    "件 a 分给了两格",
  ]);
  expect(outputProblems(cells, targets, candidates, [give("t1", "a")])).toEqual([
    "目标格 t2 没有结果",
    "目标格 t3 没有结果",
    "目标格 d1 没有结果",
  ]);
  expect(
    outputProblems(cells, new Set(["t1"]), candidates, [
      { cell_id: "t1", item_id: "a", empty_reason: { code: "X", message: "x" } },
    ]),
  ).toEqual(["格 t1 有件却带了留空原因"]);
});

test("EMPTY_ONLY: a filled target is in the plan, an empty one keeps its reason, frozen empty cells explain why", () => {
  const cells = [cell("c1", null), cell("c2", null), cell("c3", "x"), cell("c4", null, "gone")];
  const plan = normalizePlan(cells, "EMPTY_ONLY", [give("c1", "a"), none("c2")], new Set(["c4"]));
  expect(plan).toEqual([
    { cell_id: "c1", from_item_id: null, item_id: "a", empty_reason: null },
    { cell_id: "c2", from_item_id: null, item_id: null, empty_reason: { code: "NO_CANDIDATE", message: "没有候选" } },
    {
      cell_id: "c4",
      from_item_id: null,
      item_id: null,
      empty_reason: { code: "PRODUCT_FROZEN", message: "产品 gone 已冻结，这格不自动分配" },
    },
  ]);
});

test("ALL: keeping an item is no change; null keeps the item unless it moved away; swaps are listed both ways", () => {
  const cells = [cell("c1", "x"), cell("c2", "y"), cell("c3", "z"), cell("c4", "w"), cell("c5", null)];
  const plan = normalizePlan(
    cells,
    "ALL",
    // c1 keeps x; c2 and c3 swap; c4 gets nothing but w was not moved → keeps w; c5 gets nothing → stays with reason.
    [give("c1", "x"), give("c2", "z"), give("c3", "y"), none("c4"), none("c5")],
    new Set(),
  );
  expect(plan).toEqual([
    { cell_id: "c2", from_item_id: "y", item_id: "z", empty_reason: null },
    { cell_id: "c3", from_item_id: "z", item_id: "y", empty_reason: null },
    { cell_id: "c5", from_item_id: null, item_id: null, empty_reason: { code: "NO_CANDIDATE", message: "没有候选" } },
  ]);
  // The item of c1 moves to c2 and c1 finds nothing: c1 empties with the reason.
  const moved = normalizePlan([cell("c1", "x"), cell("c2", null)], "ALL", [none("c1"), give("c2", "x")], new Set());
  expect(moved).toEqual([
    { cell_id: "c1", from_item_id: "x", item_id: null, empty_reason: { code: "NO_CANDIDATE", message: "没有候选" } },
    { cell_id: "c2", from_item_id: null, item_id: "x", empty_reason: null },
  ]);
  expect(duplicatesAfter([cell("c1", "x"), cell("c2", null)], moved)).toEqual([]);
});

test("uniqueness after applying: an item planned into a cell while another untouched cell keeps it is a duplicate", () => {
  const cells = [cell("c1", "x"), cell("c2", null), cell("c3", null)];
  expect(duplicatesAfter(cells, [{ cell_id: "c2", from_item_id: null, item_id: "x" }])).toEqual(["x"]);
  // Both-null entries write nothing and never count.
  expect(
    duplicatesAfter(cells, [
      { cell_id: "c3", from_item_id: null, item_id: null },
      { cell_id: "c2", from_item_id: null, item_id: "y" },
    ]),
  ).toEqual([]);
});

test("read volume is selectors × T", () => {
  expect(readVolume([{ limit: 3 }, { limit: 3 }, { limit: 2 }])).toBe(8);
});

const product = (id: string) =>
  defineProduct({
    id,
    title: id,
    attributes: [{ name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN" }],
    title_attribute: "name",
    media: { content: ["text/plain"] },
  });
const allocator = (id: string, products: string[], isDefault: boolean) => ({
  id,
  title: id,
  description: id,
  products,
  default: isDefault,
  allocate: () => ({ assignments: [] }),
});
const game = (allocators: GameDeclaration["allocators"]): GameDeclaration =>
  defineGame({
    id: "g",
    title: "g",
    errorPrefix: "G",
    products: [product("card"), product("deck")],
    jobs: [],
    ...(allocators === undefined ? {} : { allocators }),
  });

test("default rule: one default shared by every product, else recommended_first", () => {
  const curve = allocator("curve", ["card"], true);
  const both = allocator("both", ["card", "deck"], true);
  expect(defaultAllocator(game([curve]), ["card", "card"]).id).toBe("curve");
  expect(defaultAllocator(game([curve]), ["card", "deck"]).id).toBe("recommended_first");
  expect(defaultAllocator(game([both]), ["card", "deck"]).id).toBe("both");
  expect(defaultAllocator(game([allocator("plain", ["card"], false)]), ["card"]).id).toBe("recommended_first");
  expect(defaultAllocator(game(undefined), []).id).toBe("recommended_first");
});

const candidate = (item_id: string, recommended = false, created_at = "2026-01-01T00:00:00.000Z") => ({
  item_id,
  product: "skin",
  recommended,
  created_at,
});
const target = (id: string, name: string | null, fill: boolean, group = "skin\n[]"): GroupedCell => ({
  ...cell(id, null, "skin"),
  target: true,
  group,
  name_key: name,
  fill,
});

test("the match name is `<target>.<part>` for a part, else the target; a rotation shares the target's items", () => {
  expect(matchNameOf({ target: "car.body", part: "doorL" })).toBe("car.body.doorL");
  expect(matchNameOf({ target: "car.body", part: null })).toBe("car.body");
  // The slot's own name (`car.body.2`, `level.10`) never takes part: ERP4 does not parse it.
  expect(matchNameOf({ target: "level", part: null })).toBe("level");
});

test("grouped: each cell takes the best item named for it; without fill an unnamed cell stays empty with the reason", () => {
  const cells = [target("c1", "car.body", false), target("c2", "car.door", false), target("c3", "car.wheel", false)];
  const named = new Map([
    [namedKey("skin\n[]", "car.body"), [candidate("old"), candidate("rec", true)]],
    [namedKey("skin\n[]", "car.door"), [candidate("door")]],
  ]);
  const result = recommendedFirstGrouped(cells, named, new Map());
  expect(result.map((a) => [a.cell_id, a.item_id])).toEqual([
    ["c1", "rec"],
    ["c2", "door"],
    ["c3", null],
  ]);
  expect(result[2]?.empty_reason?.message).toContain("car.wheel");
});

test("grouped: a rotation of one name takes distinct items; fill covers what the names did not, never reusing an item", () => {
  const cells = [target("c1", "car.body", true), target("c2", "car.body", true), target("c3", "car.wheel", true)];
  const named = new Map([[namedKey("skin\n[]", "car.body"), [candidate("b1"), candidate("b2")]]]);
  const filled = new Map([["skin\n[]", [candidate("b1", true), candidate("x1"), candidate("x2", true)]]]);
  const result = recommendedFirstGrouped(cells, named, filled);
  // c1, c2 take the two named items; c3 takes the group's best unused item.
  expect(
    result
      .slice(0, 2)
      .map((a) => a.item_id)
      .sort(),
  ).toEqual(["b1", "b2"]);
  expect(result[2]?.item_id).toBe("x2");
});

test("grouped: items held by cells that are not targets are never used", () => {
  const held: GroupedCell = {
    ...cell("h", "b1", "skin"),
    target: false,
    group: "skin\n[]",
    name_key: "car.body",
    fill: false,
  };
  const named = new Map([[namedKey("skin\n[]", "car.body"), [candidate("b1"), candidate("b2")]]]);
  const result = recommendedFirstGrouped([held, target("c1", "car.body", false)], named, new Map());
  expect(result.map((a) => a.item_id)).toEqual(["b2"]);
});
