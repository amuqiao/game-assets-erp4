// 写故事与拼提示词（B2-0005 §1.4、§1.5）：请求带齐卡上的词与变量、schema 只有必填字符串；校验长度与字符；单遍填空。
import { describe, expect, test } from "vitest";
import {
  candidateSeeds,
  checkStory,
  drawCard,
  fill,
  imagePrompt,
  storyRequest,
  templateMaxLength,
} from "../../../src/server/card/index.ts";
import { parseFixture } from "./fixture.ts";

const data = parseFixture();
const card = drawCard(data, candidateSeeds(5, 1)[0] as bigint, {
  card: { subject: "fox", prop: "a taco", role: null },
});

describe("storyRequest", () => {
  test("the user message lists the card's non-empty slots and the variables; the schema is required strings", () => {
    const r = storyRequest(data, "pixel", card, { width: 38, height: 52, composition: "filled", brief: null });
    expect(r.messages[0]?.content).toBe("Weave all words. Never write about: text.");
    expect(r.messages[1]?.content).toBe(
      "38x52 filled\nsubject · subject: fox\nmodifier · prop: a taco\nsetting · scene: a beach\nRequest: ",
    );
    expect(r.output).toMatchObject({
      kind: "JSON",
      name: "bead_story_pixel",
      schema: {
        type: "object",
        required: ["title", "subject", "background", "story_zh"],
        additionalProperties: false,
      },
    });
    expect(JSON.stringify(r.output)).not.toContain("maxLength");
    expect(r.reasoning_effort).toBe("low");
  });

  test("a story's slot list limits the words given to the model", () => {
    const r = storyRequest(data, "illustration", card, {
      width: 17,
      height: 18,
      composition: "transparent",
      brief: "snow",
      colors: 6,
    });
    expect(r.messages[0]?.content).toBe("Plan 6 colors. subject · subject: fox\nsetting · scene: a beach snow");
  });
});

describe("checkStory", () => {
  const good = { title: "狐狸", subject: "a fox", background: "a beach", story_zh: "狐狸去海边" };

  test("a good story comes back trimmed", () => {
    expect(checkStory(data, "pixel", { ...good, subject: "  a fox " })).toEqual({
      ok: true,
      fields: { ...good, subject: "a fox" },
    });
  });

  test("empty, too long, non-ASCII and malformed outputs are rejected with reasons", () => {
    const bad = checkStory(data, "pixel", { ...good, title: " ", subject: "x".repeat(51), background: "海滩" });
    expect(bad).toEqual({
      ok: false,
      reasons: ["title 是空的", "subject 51 个字符，须 ≤ 50 个", "background 只能用英文字符"],
    });
    const malformed = checkStory(data, "pixel", { title: "x" });
    expect(malformed.ok).toBe(false);
  });

  test("empty_ok fields may be empty", () => {
    const r = checkStory(data, "illustration", { title: "狐", story_zh: "狐", subject_en: "a fox", scene_en: "" });
    expect(r.ok).toBe(true);
  });
});

describe("templates", () => {
  test("fill is single-pass: inserted text is not expanded", () => {
    expect(fill("{{a}} and {{b}}", { a: "{{b}}", b: "x" })).toBe("{{b}} and x");
    expect(() => fill("{{c}}", {})).toThrow("template needs {{c}}");
  });

  test("an image prompt fills story fields, fragments and variables", () => {
    const story = { title: "狐狸", subject: "a fox", background: "a beach", story_zh: "" };
    expect(imagePrompt(data, "whole", story, { colors: 13, grid: "GRID." })).toBe(
      "Whole: a fox on a beach. GRID. Cute and round. 13 colors. Avoid: text.",
    );
  });

  test("the longest possible prompt bounds every real prompt", () => {
    const story = { title: "x", subject: "s".repeat(50), background: "b".repeat(50), story_zh: "" };
    const prompt = imagePrompt(data, "whole", story, { colors: 13, grid: "G".repeat(30) });
    expect(prompt.length).toBeLessThanOrEqual(templateMaxLength(data, "whole", { colors: 2, grid: 30 }));
  });
});
