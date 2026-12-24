// 美术设计与拼提示词（B2-0005 §1.4、§1.5）：请求带齐卡上的词与变量、schema 只有必填字符串；校验长度与字符；单遍填空。
import { describe, expect, test } from "vitest";
import { missingRequirements } from "../../../src/server/art/chains/pixel-openai/direction.ts";
import { artSizeByKey } from "../../../src/server/art/sizes.ts";
import {
  checkDesign,
  designRequest,
  drawIngredients,
  fill,
  imagePrompt,
  templateMaxLength,
} from "../../../src/server/card/index.ts";
import { parseFixture } from "./fixture.ts";

const data = parseFixture();
const card = {
  ingredients: drawIngredients(5, { subject: "fox", required: ["a taco"], excluded: ["boat"] }),
  model: "test",
  concept: {
    title: "狐狸",
    summary_zh: "狐狸吃塔可",
    subject: "fox",
    concept: "fox eating a taco",
    action: "eating",
    props: "a taco",
    environment: "",
    emotion: "happy",
  },
};
describe("designRequest", () => {
  test("the user message lists the story and constraints and the variables; the schema is required strings", () => {
    const r = designRequest(data, "pixel", card, { width: 38, height: 52, composition: "filled", brief: null });
    expect(r.messages[0]?.content).toBe("Plan the composition. Never write about: text.");
    expect(JSON.parse(r.messages[1]?.content.split("\n")[1] ?? "")).toMatchObject({
      story: card.concept,
      REQUIRED: ["fox", "a taco"],
      EXCLUDE: ["boat"],
    });
    expect(r.output).toMatchObject({
      kind: "JSON",
      name: "bead_design_pixel",
      schema: {
        type: "object",
        required: ["title", "subject", "background", "design_zh"],
        additionalProperties: false,
      },
    });
    expect(JSON.stringify(r.output)).not.toContain("maxLength");
    expect(r.reasoning_effort).toBe("low");
  });
});

describe("checkDesign", () => {
  const good = { title: "狐狸", subject: "a fox", background: "a beach", design_zh: "狐狸去海边" };

  test("a good design comes back trimmed", () => {
    expect(checkDesign(data, "pixel", { ...good, subject: "  a fox " })).toEqual({
      ok: true,
      fields: { ...good, subject: "a fox" },
    });
  });

  test("typographic quotes in English normalize before rendering, Chinese typography stays intact", () => {
    const input = { ...good, background: "behind the fox’s “den”", design_zh: "狐狸的“家”" };
    expect(checkDesign(data, "pixel", input)).toEqual({
      ok: true,
      fields: { ...input, background: 'behind the fox\'s "den"' },
    });
  });

  test("empty, too long, non-ASCII and malformed outputs are rejected with reasons", () => {
    const bad = checkDesign(data, "pixel", { ...good, title: " ", subject: "x".repeat(51), background: "海滩" });
    expect(bad).toEqual({
      ok: false,
      reasons: ["title 是空的", "subject 51 个字符，须 ≤ 50 个", "background 只能用英文字符"],
    });
    const malformed = checkDesign(data, "pixel", { title: "x" });
    expect(malformed.ok).toBe(false);
  });

  test("empty_ok fields may be empty", () => {
    const r = checkDesign(data, "scene", { title: "狐", scene_en: "" });
    expect(r.ok).toBe(true);
  });
});

describe("templates", () => {
  test("fill is single-pass: inserted text is not expanded", () => {
    expect(fill("{{a}} and {{b}}", { a: "{{b}}", b: "x" })).toBe("{{b}} and x");
    expect(() => fill("{{c}}", {})).toThrow("template needs {{c}}");
  });

  test("an image prompt fills design fields, fragments and variables", () => {
    const design = { title: "狐狸", subject: "a fox", background: "a beach", design_zh: "" };
    expect(imagePrompt(data, "whole", design, { colors: 13, grid: "GRID." })).toBe(
      "Whole: a fox on a beach. GRID. Cute and round. 13 colors. Avoid: text.",
    );
  });

  test("the longest possible prompt bounds every real prompt", () => {
    const design = { title: "x", subject: "s".repeat(50), background: "b".repeat(50), design_zh: "" };
    const prompt = imagePrompt(data, "whole", design, { colors: 13, grid: "G".repeat(30) });
    expect(prompt.length).toBeLessThanOrEqual(templateMaxLength(data, "whole", { colors: 2, grid: 30 }));
  });
});

test("a compact template is validated and participates in the prompt length bound", () => {
  const alternate = {
    ...data,
    images: {
      ...data.images,
      whole: { ...data.images.whole, compact_template: "Tiny {{subject}} {{grid}}. {{colors}} colors." },
    },
  };
  const design = { title: "狐狸", subject: "a fox", background: "a beach", design_zh: "" };
  const prompt = imagePrompt(alternate, "whole", design, { colors: 3, grid: "GRID", compact: true });
  expect(prompt).toBe("Tiny a fox GRID. 3 colors.");
  expect(imagePrompt(alternate, "whole", design, { colors: 3, grid: "GRID" })).toContain("Whole:");
  expect(prompt.length).toBeLessThanOrEqual(templateMaxLength(alternate, "whole", { colors: 2, grid: 4 }));
});

test("a required prop cannot be hidden in palette or unused background", () => {
  const fields = { subject: "fox", background: "a taco", palette: "a taco" };
  expect(missingRequirements(artSizeByKey("s38x52"), "sprite", card, fields)).toContain("a taco");
  expect(missingRequirements(artSizeByKey("s38x52"), "whole", card, fields)).toEqual([]);
});
