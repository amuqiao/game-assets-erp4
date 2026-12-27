import { describe, expect, test } from "vitest";
import {
  bannedWords,
  conceptRequest,
  contains,
  drawIngredients,
  SUBJECT_WEIGHTS,
} from "../../../src/server/card/index.ts";

describe("creative ingredients", () => {
  test("strategies share one subject stream and versioned origins", () => {
    for (let seed = 0; seed < 100; seed++) {
      const free = drawIngredients(seed, { strategy: "free" });
      const guided = drawIngredients(seed);
      const collision = drawIngredients(seed, { strategy: "collision" });
      expect(guided).toEqual(drawIngredients(seed));
      expect(free.subject).toBe(guided.subject);
      expect(collision.subject).toBe(guided.subject);
      expect(collision.origins.map((o) => o.name)).toEqual([free.subject, ...collision.inspirations]);
      expect(new Set(collision.origins.map((o) => o.name.toLowerCase())).size).toBe(3);
      expect(collision.origins.some((o) => bannedWords.some((b) => contains(o.name, b)))).toBe(false);
      expect(free.direction).toBeNull();
      expect(guided.direction).toBeTruthy();
    }
  });
  test("manual subject and explicit inspiration do not pretend to have external origins", () => {
    const ingredients = drawIngredients(0, { strategy: "collision", subject: "sandwich", inspirations: ["fork"] });
    expect(ingredients.origins).toEqual([]);
    expect(ingredients.inspirations).toEqual(["fork"]);
    const request = conceptRequest(ingredients);
    expect(request.reasoning_effort).toBe("low");
    expect(request.messages[0]?.content).not.toContain("sandwich");
    expect(request.messages[1]?.content).toContain("sandwich");
  });
  test("each subject category works, an excluded term is removed before sampling", () => {
    for (const category of Object.keys(SUBJECT_WEIGHTS) as (keyof typeof SUBJECT_WEIGHTS)[]) {
      const start = drawIngredients(0, { category });
      expect(start.origins[0]?.category).toBe(category);
      expect(drawIngredients(0, { category, excluded: [start.subject] }).subject).not.toBe(start.subject);
    }
  });
});
