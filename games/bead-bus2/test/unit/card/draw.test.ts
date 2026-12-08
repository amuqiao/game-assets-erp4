// 抽卡（B2-0005 §1.3）：同数据同种子同卡；每个签一条独立的流，加签不改其他签；被禁的词抽不到；覆盖与限定池；卡串格式。
import { describe, expect, test } from "vitest";
import {
  candidateSeeds,
  cardOverride,
  cardString,
  drawCard,
  HAND_POOL,
  imageColors,
  NoWordsError,
  subjectOf,
} from "../../../src/server/card/index.ts";
import { fixtureInput, parseFixture } from "./fixture.ts";

const seeds = candidateSeeds(11, 40);

describe("drawCard", () => {
  test("same data and seed give the same card, in slot order, with values from the slot's pools", () => {
    const data = parseFixture();
    const card = drawCard(data, seeds[0] as bigint);
    expect(drawCard(data, seeds[0] as bigint)).toEqual(card);
    expect(card.map((e) => e.slot)).toEqual(["subject", "prop", "role", "scene"]);
    for (const seed of seeds)
      for (const e of drawCard(data, seed)) {
        const slot = data.slots.find((s) => s.key === e.slot);
        if (e.value === null) expect(slot?.none_weight).toBeGreaterThan(0);
        else expect(data.pools.get(e.pool as string)?.available).toContain(e.value);
      }
  });

  test("a banned word is never drawn", () => {
    const data = parseFixture();
    for (const seed of seeds) expect(drawCard(data, seed).find((e) => e.slot === "scene")?.value).toBe("a beach");
  });

  test("adding a slot leaves the other slots' draws unchanged", () => {
    const before = parseFixture();
    const input = fixtureInput();
    input.cardPools.slots.splice(1, 0, { key: "mood", tier: "modifier", title: "心情", pools: { roles: 1 } });
    const after = parseFixture(input);
    for (const seed of seeds) {
      const a = drawCard(after, seed).filter((e) => e.slot !== "mood");
      expect(a).toEqual(drawCard(before, seed));
    }
  });

  test("card overrides replace draws; pools limit the draw and never give none", () => {
    const data = parseFixture();
    for (const seed of seeds) {
      const card = drawCard(data, seed, { card: { role: "pirate", prop: null }, pools: { subject: ["foods"] } });
      expect(card.find((e) => e.slot === "role")).toMatchObject({ value: "pirate", pool: HAND_POOL });
      expect(card.find((e) => e.slot === "prop")).toMatchObject({ value: null, pool: null });
      expect(card.find((e) => e.slot === "subject")?.pool).toBe("foods");
      const limited = drawCard(data, seed, { pools: { role: ["roles"] } });
      expect(limited.find((e) => e.slot === "role")?.value).not.toBeNull();
    }
  });

  test("a full override draws nothing and gives back the same card", () => {
    const data = parseFixture();
    const card = drawCard(data, seeds[3] as bigint);
    const again = drawCard(data, seeds[9] as bigint, { card: cardOverride(card) });
    expect(again.map((e) => e.value)).toEqual(card.map((e) => e.value));
  });

  test("a slot with no drawable word and no none fails with its key", () => {
    const input = fixtureInput();
    input.contentRules.word_rules.push({ id: "beach", title: "x", status: "banned", note: "", words: ["a beach"] });
    const data = parseFixture(input);
    expect(() => drawCard(data, seeds[0] as bigint)).toThrow(NoWordsError);
    try {
      drawCard(data, seeds[0] as bigint);
    } catch (e) {
      expect((e as NoWordsError).slot).toBe("scene");
    }
  });
});

describe("card string, subject and colors", () => {
  test("non-empty slots become slot=word; and the subject is the naming slot's value", () => {
    const data = parseFixture();
    const card = drawCard(data, seeds[0] as bigint, { card: { subject: "fox", prop: null, role: "king" } });
    expect(cardString(card)).toBe("subject=fox;role=king;scene=a beach;");
    expect(subjectOf(data, card)).toBe("fox");
  });

  test("colors: the parameter wins, else the fixed value, else a draw from the weights", () => {
    const data = parseFixture();
    expect(imageColors(data, "whole", seeds[0] as bigint, 7)).toBe(7);
    expect(imageColors(data, "sprite", seeds[0] as bigint)).toBe(9);
    const drawn = new Set(seeds.map((s) => imageColors(data, "whole", s)));
    expect([...drawn].every((c) => c === 12 || c === 13)).toBe(true);
  });
});
