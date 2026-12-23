import { expect, test } from "vitest";
import {
  cardLabGame,
  combo,
  deck,
  drawBatch,
  drawCard,
  drawElementPreset,
  drawFivePreset,
  makeCombo,
  makeDeck,
} from "../../module.ts";
import { cheapest, strongest } from "../../src/server/index.ts";
import { attributeProblems } from "./support/attributes.ts";
import { card, input, runLeaf, runOrchestrated } from "./support/fakes.ts";

const candidates = (cards: readonly { power: number; cost: number }[]) =>
  cards.map((c, index) => ({
    index,
    attributes: { title: `c${index}`, element: "fire", rarity: "common", ...c },
  }));

test("strongest ranks by power minus cost, highest first; ties keep the draw order", () => {
  const cards = candidates([
    { power: 10, cost: 5 }, // 5
    { power: 12, cost: 1 }, // 11
    { power: 6, cost: 1 }, // 5, ties with index 0
    { power: 5, cost: 0 }, // 5, ties again
  ]);
  expect(strongest.rank(cards)).toEqual([1, 0, 2, 3]);
});

test("cheapest ranks by cost, lowest first; ties keep the draw order", () => {
  const cards = candidates([
    { power: 10, cost: 5 },
    { power: 12, cost: 1 },
    { power: 6, cost: 1 },
    { power: 6, cost: 0 },
  ]);
  expect(cheapest.rank(cards)).toEqual([3, 1, 2, 0]);
});

test("a ranking lists every candidate index once and follows the candidates' own indexes", () => {
  const shifted = candidates([
    { power: 1, cost: 0 },
    { power: 9, cost: 0 },
  ]).map((c) => ({ ...c, index: c.index + 10 }));
  expect(strongest.rank(shifted)).toEqual([11, 10]);
  expect(strongest.rank([])).toEqual([]);
});

test("a candidate that is not a card fails loudly", () => {
  expect(() => strongest.rank([{ index: 0, attributes: { title: "x" } }])).toThrow(/not a card/);
});

test("card_lab.card_draw allows exactly the declared preferences, defaults to strongest and recommends one", () => {
  if (drawCard.kind !== "PRODUCTION") throw new Error("card_lab.card_draw is a production");
  expect(drawCard.preferences).toEqual({ allowed: ["strongest", "cheapest"], default: "strongest" });
  expect(drawCard.recommend).toBe(1);
  const ids = cardLabGame.preferences?.map((p) => p.id);
  expect(ids).toEqual(drawCard.preferences?.allowed);
});

test("card_lab.combo_make: synergy is both cards' power, plus 20 for a shared element", async () => {
  const same = await runLeaf(
    makeCombo,
    { title: "FF" },
    { inputs: { lead: [card("fire", 15)], support: [card("fire", 10)] } },
  );
  const mixed = await runLeaf(
    makeCombo,
    { title: "FW" },
    { inputs: { lead: [card("fire", 15)], support: [card("water", 10)] } },
  );
  expect(same.items.map((i) => i.attributes)).toEqual([{ title: "FF", synergy: 45 }]);
  expect(mixed.items.map((i) => i.attributes)).toEqual([{ title: "FW", synergy: 25 }]);
  expect(new TextDecoder().decode(same.items[0]?.content.bytes)).toBe("FF synergy=45");
});

test("card_lab.combo_make: the synergy stays inside the declared range at its extremes", async () => {
  const run = (a: string, b: string, pa: number, pb: number) =>
    runLeaf(makeCombo, { title: "x" }, { inputs: { lead: [card(a, pa)], support: [card(b, pb)] } });
  for (const output of [
    await run("air", "air", 20, 20),
    await run("air", "fire", 0, 0),
    await run("fire", "fire", 0, 0),
  ]) {
    const [item] = output.items;
    expect(item && attributeProblems(combo, item.attributes)).toEqual([]);
  }
  expect((await run("air", "air", 20, 20)).items[0]?.attributes.synergy).toBe(60);
});

test("card_lab.combo_make reads both declared inputs and rejects a source that is not a card", async () => {
  expect(makeCombo.kind === "PRODUCTION" && makeCombo.inputs).toEqual(["lead", "support"]);
  const notACard = input("combo", { title: "t", synergy: 1 });
  await expect(
    runLeaf(makeCombo, { title: "x" }, { inputs: { lead: [notACard], support: [card("fire", 1)] } }),
  ).rejects.toThrow(/not a card/);
  // Both roles are required parameters: a missing support card is rejected before the Job runs.
  expect(() => makeCombo.params.parse({ title: "x", lead: "lead-item" })).toThrow();
  expect(() => makeCombo.params.parse({ title: "" })).toThrow();
});

test("card_lab.deck_make runs the two checkpoints in order and orders elements canonically without duplicates", async () => {
  const { output, steps } = await runOrchestrated(
    makeDeck,
    { title: "混合", themes: ["water", "fire", "water"] },
    { inputs: { core: [input("combo", { title: "c", synergy: 1 })] } },
  );
  expect(steps).toEqual(["draft", "settle"]);
  expect(output.items.map((i) => i.attributes)).toEqual([{ title: "混合", elements: ["fire", "water"] }]);
  expect(new TextDecoder().decode(output.items[0]?.content.bytes)).toBe("混合 [fire,water]");
});

test("card_lab.deck_make adds the optional extra card's element when one is bound, and works without it", async () => {
  const withExtra = await runOrchestrated(
    makeDeck,
    { title: "d", themes: ["water", "fire"] },
    { inputs: { core: [input("combo", { title: "c", synergy: 1 })], extra: [card("air", 1)] } },
  );
  expect(withExtra.output.items[0]?.attributes.elements).toEqual(["fire", "water", "air"]);
  const without = await runOrchestrated(
    makeDeck,
    { title: "d", themes: ["fire"] },
    { inputs: { core: [input("combo", { title: "c", synergy: 1 })] } },
  );
  expect(without.output.items[0]?.attributes.elements).toEqual(["fire"]);
});

test("card_lab.deck_make output satisfies the deck product, and its params bound the themes", async () => {
  const { output } = await runOrchestrated(
    makeDeck,
    { title: "all", themes: ["air", "earth", "water", "fire"] },
    { inputs: { core: [input("combo", { title: "c", synergy: 1 })] } },
  );
  const [item] = output.items;
  expect(item && attributeProblems(deck, item.attributes)).toEqual([]);
  expect(item?.attributes.elements).toEqual(["fire", "water", "earth", "air"]);
  expect(item && deck.validate_content?.(item.content.bytes, item.attributes)).toEqual([]);
  expect(() => makeDeck.params.parse({ title: "x", themes: [] })).toThrow();
  expect(() => makeDeck.params.parse({ title: "x", themes: ["fire", "fire", "fire", "fire", "fire"] })).toThrow();
  expect(makeDeck.kind === "PRODUCTION" && makeDeck.execution === "ORCHESTRATED" && makeDeck.child_types).toEqual([]);
});

test("card_lab.card_draw_batch plans one card_lab.card_draw per entry with consecutive seeds, and keeps only matched cards", () => {
  if (drawBatch.kind !== "BATCH") throw new Error("batch expected");
  expect([drawBatch.entry_type, drawBatch.select]).toEqual(["card_lab.card_draw", "MATCHED"]);
  const params = drawBatch.params.parse({
    seed: 10,
    draws: [
      { element: "fire", count: 3 },
      { element: "water", count: 2 },
    ],
  });
  const entries = drawBatch.plan(params);
  expect(entries).toEqual([
    { seed: 10, count: 3, element: "fire" },
    { seed: 11, count: 2, element: "water" },
  ]);
  // Every planned entry is itself a valid card_lab.card_draw submission.
  for (const entry of entries) expect(() => drawCard.params.parse(entry)).not.toThrow();
});

test("card_lab.card_draw_batch plan is pure, wraps the seed range, and stays within 1..50 entries", () => {
  if (drawBatch.kind !== "BATCH") throw new Error("batch expected");
  const params = drawBatch.params.parse({
    seed: 2 ** 32 - 1,
    draws: Array.from({ length: 20 }, () => ({ element: "air", count: 5 })),
  });
  const entries = drawBatch.plan(params);
  expect(entries).toEqual(drawBatch.plan(params));
  expect(entries).toHaveLength(20);
  expect(entries.map((e) => e.seed).slice(0, 3)).toEqual([2 ** 32 - 1, 0, 1]);
  expect(() => drawBatch.params.parse({ seed: 1, draws: [] })).toThrow();
  expect(() =>
    drawBatch.params.parse({ seed: 1, draws: Array.from({ length: 21 }, () => ({ element: "air", count: 1 })) }),
  ).toThrow();
  // The platform adds target_grade to a MATCHED batch: the game must not declare it.
  expect(() =>
    drawBatch.params.parse({ seed: 1, draws: [{ element: "air", count: 1 }], target_grade: "casual" }),
  ).toThrow();
});

test("presets name existing jobs and fit their parameters; fill keys are real parameters", () => {
  for (const preset of cardLabGame.presets ?? []) {
    const job = cardLabGame.jobs.find((j) => j.type === preset.job_type);
    expect(job, preset.key).toBeDefined();
    for (const key of preset.fill ?? []) expect(job?.params.shape, `${preset.key}.${key}`).toHaveProperty(key);
    expect(() => job?.params.parse(preset.params)).not.toThrow();
  }
  expect(drawFivePreset.fill).toBeUndefined();
  expect(drawElementPreset.fill).toEqual(["element"]);
});
