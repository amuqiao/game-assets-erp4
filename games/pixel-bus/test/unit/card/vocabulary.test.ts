import { describe, expect, test } from "vitest";
import {
  adaptCldr,
  adaptCorpora,
  CATEGORY_TITLES,
  mergeVocabulary,
  VOCAB_VERSION,
  VOCABULARY,
} from "../../../src/server/card/vocabulary.ts";

const annotation = (language: string, entries: Record<string, string>) => ({
  annotations: {
    identity: { language },
    annotations: Object.fromEntries(Object.entries(entries).map(([key, name]) => [key, { tts: [name] }])),
  },
});
const emoji = [
  "# subgroup: animal-mammal",
  "1F98A ; fully-qualified # fox",
  "# subgroup: place-building",
  "1F3E5 ; fully-qualified # hospital",
  "# subgroup: unsupported",
  "1F3E0 ; fully-qualified # house",
].join("\n");

describe("external vocabulary adapters", () => {
  test("the requested Corpora collection supplies words without invented spelling or translations", () => {
    const terms = adaptCorpora(
      { animals: ["  Red Fox ", "cat", "café", "a;b"], other: ["hospital"] },
      "animals",
      "animal",
      "fixture",
    );
    expect(terms.map(({ name, zh }) => ({ name, zh }))).toEqual([
      { name: "red fox", zh: null },
      { name: "cat", zh: null },
    ]);
    expect(terms.every((term) => term.sources.includes("fixture"))).toBe(true);
  });
  test("a missing or malformed upstream collection fails instead of becoming an empty pool", () => {
    expect(() => adaptCorpora({ other: ["cat"] }, "animals", "animal", "fixture")).toThrow();
    expect(() => adaptCorpora({ animals: ["cat", 3] }, "animals", "animal", "fixture")).toThrow();
    expect(() => adaptCorpora({ animals: [] }, "animals", "animal", "fixture")).toThrow();
  });
  test("official emoji subgroups keep scenes separate from objects and pair the same bilingual annotation", () => {
    const terms = adaptCldr(
      annotation("en", { "🦊": "fox", "🏥": "hospital", "🏠": "house" }),
      annotation("zh", { "🦊": "狐狸" }),
      emoji,
      { "animal-mammal": "animal", "place-building": "scene" },
      "cldr-fixture",
    );
    expect(terms.map(({ name, category, zh }) => ({ name, category, zh }))).toEqual([
      { name: "fox", category: "animal", zh: "狐狸" },
      { name: "hospital", category: "scene", zh: null },
    ]);
    expect(terms[0]?.sources[0]).toBe("cldr-fixture#1F98A");
    expect(() => adaptCldr(annotation("fr", {}), annotation("zh", {}), emoji, {}, "fixture")).toThrow(
      /locale mismatch/,
    );
  });
  test("deduplication merges provenance and translation while preserving distinct purposes", () => {
    const animal = adaptCorpora({ items: ["FOX"] }, "items", "animal", "a");
    const object = adaptCorpora({ items: ["fox"] }, "items", "object", "b");
    const translated = adaptCldr(
      annotation("en", { "🦊": "fox" }),
      annotation("zh", { "🦊": "狐狸" }),
      emoji,
      { "animal-mammal": "animal" },
      "c",
    );
    const merged = mergeVocabulary([animal, object, translated]);
    expect(merged).toHaveLength(2);
    const fox = merged.find(({ category }) => category === "animal");
    expect(fox?.sources).toEqual(["a", "c#1F98A"]);
    expect(fox?.zh).toBe("狐狸");
    expect(mergeVocabulary([translated, object, animal])).toEqual(merged);
    expect(animal[0]?.zh).toBeNull();
  });
});

test("offline snapshots expose valid, source-backed, unique terms to the creative sampler", () => {
  expect(VOCABULARY.length).toBeGreaterThan(0);
  expect(new Set(VOCABULARY.map(({ id }) => id)).size).toBe(VOCABULARY.length);
  expect(VOCAB_VERSION).toMatch(/^[a-f0-9]{12}$/);
  for (const term of VOCABULARY) {
    expect(CATEGORY_TITLES).toHaveProperty(term.category);
    expect(term.sources.length).toBeGreaterThan(0);
    expect(term.name).toMatch(/^[\x20-\x7e]{1,60}$/);
    expect(term.name).not.toMatch(/[;=]/);
  }
  for (const category of Object.keys(CATEGORY_TITLES))
    expect(VOCABULARY.some((term) => term.category === category)).toBe(true);
});
