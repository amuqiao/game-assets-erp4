// 美术设计与拼提示词（B2-0005 §1.4、§1.5）：请求带齐卡上的词与变量、schema 只有必填字符串；校验长度与字符；单遍填空。
import { describe, expect, test } from "vitest";
import {
  candidateSeeds,
  checkDesign,
  designRequest,
  drawCard,
  fill,
  imagePrompt,
  templateMaxLength,
} from "../../../src/server/card/index.ts";
import { parseFixture } from "./fixture.ts";

const data = parseFixture();
const card = drawCard(data, candidateSeeds(5, 1)[0] as bigint, {
  card: { subject: "fox", prop: "a taco", role: null },
});

describe("designRequest", () => {
  test("the user message lists the card's non-empty slots and the variables; the schema is required strings", () => {
    const r = designRequest(data, "pixel", card, { width: 38, height: 52, composition: "filled", brief: null });
    expect(r.messages[0]?.content).toBe("Plan the composition. Never write about: text.");
    expect(r.messages[1]?.content).toBe(
      "38x52 filled\n[REQUIRED] subject · subject: fox\n[REQUIRED] modifier · prop: a taco\n[EXCLUDE] modifier · role: omit\n[RANDOM] setting · scene: a beach",
    );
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

  test("a design's slot list limits the words given to the model", () => {
    const r = designRequest(data, "scene", card, { width: 17, height: 18, composition: "transparent", brief: "snow" });
    expect(r.messages[0]?.content).toBe("Plan. snow");
    expect(r.messages[1]?.content).toBe("17x18\n[REQUIRED] subject · subject: fox\n[RANDOM] setting · scene: a beach");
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
