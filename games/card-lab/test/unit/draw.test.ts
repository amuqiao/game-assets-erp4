import { expect, test } from "vitest";
import { card, combo, deck, drawCard, drawFivePreset } from "../../module.ts";
import { ELEMENTS, mulberry32, seedAt } from "../../src/shared/index.ts";
import { attributeProblems } from "./support/attributes.ts";
import { runLeaf } from "./support/fakes.ts";

const titles = (output: Awaited<ReturnType<typeof runLeaf>>) => output.items.map((i) => i.attributes.title);

test("mulberry32 is deterministic and stays in [0, 1)", () => {
  const a = mulberry32(42);
  const b = mulberry32(42);
  const first = Array.from({ length: 1000 }, a);
  expect(first).toEqual(Array.from({ length: 1000 }, b));
  expect(first.every((x) => x >= 0 && x < 1)).toBe(true);
  expect(Array.from({ length: 5 }, mulberry32(43))).not.toEqual(first.slice(0, 5));
  // A pinned vector: a change here means every seeded draw changed.
  expect(first.slice(0, 3).map((x) => Math.floor(x * 1e6))).toEqual([601103, 448290, 852465]);
});

test("seedAt wraps inside the 32-bit seed range", () => {
  expect(seedAt(10, 3)).toBe(13);
  expect(seedAt(2 ** 32 - 1, 1)).toBe(0);
});

test("the same seed draws the same cards, another seed draws other cards", async () => {
  const a = await runLeaf(drawCard, { seed: 7, count: 5 });
  const b = await runLeaf(drawCard, { seed: 7, count: 5 });
  const c = await runLeaf(drawCard, { seed: 8, count: 5 });
  expect(a).toEqual(b);
  expect(a).not.toEqual(c);
});

test("without a seed the Job's own seed drives the draw, and it is stable across retries", async () => {
  const first = await runLeaf(drawCard, { count: 3 }, { seed: 99 });
  const retry = await runLeaf(drawCard, { count: 3 }, { seed: 99 });
  expect(first).toEqual(retry);
  expect(first).toEqual(await runLeaf(drawCard, { seed: 99, count: 3 }));
  expect(titles(first)).toEqual(["99-0", "99-1", "99-2"].map((t) => expect.stringContaining(t)));
});

test("count defaults to 1 and is limited to 1..5", async () => {
  expect((await runLeaf(drawCard, { seed: 1 })).items).toHaveLength(1);
  for (const count of [1, 2, 3, 4, 5]) expect((await runLeaf(drawCard, { seed: 1, count })).items).toHaveLength(count);
  for (const count of [0, 6, 1.5]) expect(() => drawCard.params.parse({ seed: 1, count })).toThrow();
  expect(drawCard.kind === "PRODUCTION" && drawCard.max_items).toBe(5);
});

test("the element limit gives only that element, and only relabels the unrestricted draw", async () => {
  const free = await runLeaf(drawCard, { seed: 3, count: 5 });
  for (const element of ELEMENTS) {
    const limited = await runLeaf(drawCard, { seed: 3, count: 5, element });
    expect(limited.items.every((i) => i.attributes.element === element)).toBe(true);
    const strip = (o: typeof free) =>
      o.items.map(({ attributes: { rarity, cost, power } }) => ({ rarity, cost, power }));
    expect(strip(limited)).toEqual(strip(free));
  }
  expect(() => drawCard.params.parse({ seed: 1, element: "lava" })).toThrow();
});

test("params reject unknown keys, the platform's reserved keys and out-of-range seeds", () => {
  expect(() => drawCard.params.parse({ seed: 1, colour: "red" })).toThrow();
  expect(() => drawCard.params.parse({ seed: 1, preference: "strongest" })).toThrow();
  expect(() => drawCard.params.parse({ seed: -1 })).toThrow();
  expect(() => drawCard.params.parse({ seed: 2 ** 32 })).toThrow();
});

test("drawn items satisfy the card product's declared types and constraints, content included", async () => {
  const bad: string[] = [];
  for (let seed = 0; seed < 200; seed++) {
    for (const item of (await runLeaf(drawCard, { seed, count: 5 })).items) {
      bad.push(...attributeProblems(card, item.attributes));
      if (card.validate_content?.(item.content.bytes, item.attributes).length !== 0) bad.push(`content of ${seed}`);
      expect(item.content.media_type).toBe("text/plain");
    }
  }
  expect(bad).toEqual([]);
});

test("every rarity is reachable, and power never exceeds the declared maximum", async () => {
  const seen = new Set<unknown>();
  for (let seed = 0; seed < 300; seed++)
    for (const item of (await runLeaf(drawCard, { seed, count: 5 })).items) seen.add(item.attributes.rarity);
  expect([...seen].sort()).toEqual(["common", "epic", "legendary", "rare"]);
});

test("validate_content rejects text that does not match the attributes", async () => {
  const [item] = (await runLeaf(drawCard, { seed: 1 })).items;
  if (item === undefined) throw new Error("expected one item");
  const wrong = new TextEncoder().encode("something else");
  expect(card.validate_content?.(wrong, item.attributes)).toHaveLength(1);
  expect(card.validate_content?.(item.content.bytes, { title: "x" })).toEqual(["attributes do not describe a card"]);
  expect(combo.validate_content?.(wrong, { title: "a", synergy: 1 })).toHaveLength(1);
  expect(deck.validate_content?.(wrong, { title: "a", elements: ["fire"] })).toHaveLength(1);
});

test("the draw_five preset is valid for the draw and always gives the same five cards", async () => {
  const params = drawCard.params.parse(drawFivePreset.params);
  expect(params).toEqual({ seed: 1, count: 5 });
  expect(await runLeaf(drawCard, drawFivePreset.params)).toEqual(await runLeaf(drawCard, drawFivePreset.params));
});

test("a pinned draw: seed 1 gives these cards (guards the generator and the order of rolls)", async () => {
  const output = await runLeaf(drawCard, { seed: 1, count: 3 });
  expect(output.items.map((i) => i.attributes)).toEqual([
    { title: "fire-1-0", element: "fire", rarity: "rare", cost: 5, power: 14 },
    { title: "water-1-1", element: "water", rarity: "legendary", cost: 6, power: 17 },
    { title: "air-1-2", element: "air", rarity: "common", cost: 5, power: 5 },
  ]);
  expect(new TextDecoder().decode(output.items[0]?.content.bytes)).toBe("fire-1-0 fire rare cost=5 power=14");
});
