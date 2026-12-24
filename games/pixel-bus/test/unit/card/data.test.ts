import { describe, expect, test } from "vitest";
import { fixtureInput, parseFixture, problemsOf } from "./fixture.ts";

describe("prompts config", () => {
  test("templates may only use design fields, fragments and the known variables", () => {
    const input = fixtureInput();
    (input.cardPrompts.images as Record<string, Record<string, unknown>>).sprite = {
      design: "pixel",
      colors: { fixed: 9 },
      template: "{{subject}} {{scene}} {{colors}}",
      compact_template: "{{subject}}",
    };
    (input.cardPrompts.designs as Record<string, Record<string, unknown>>).pixel = {
      ...((input.cardPrompts.designs as Record<string, Record<string, unknown>>).pixel as object),
      user: "{{words}} {{brief}} {{colors}}",
    };
    const message = problemsOf(input);
    expect(message).toContain("image sprite: unknown {{scene}}");
    expect(message).toContain("design pixel: unknown {{colors}}");
  });

  test("a field no template uses, a fragment no template uses and split designs that differ are rejected", () => {
    const input = fixtureInput();
    const images = input.cardPrompts.images as Record<string, Record<string, unknown>>;
    images.whole = { ...images.whole, template: "{{subject}} {{grid}} {{colors}}" };
    images.sprite = { ...images.sprite, template: "{{subject}} {{grid}} {{colors}}" };
    images.backdrop = {
      ...images.backdrop,
      design: "scene",
      template: "{{scene_en}}",
      compact_template: "{{scene_en}}",
    };
    const message = problemsOf(input);
    expect(message).toContain("design pixel: field background is used by no image template");
    expect(message).toContain("fragment look is used by no image template");
    expect(message).toContain("images sprite and backdrop must use the same design");
  });

  test("a design needs words, brief and a short title", () => {
    const input = fixtureInput();
    const designs = input.cardPrompts.designs as Record<string, Record<string, Record<string, unknown>>>;
    designs.pixel = { ...designs.pixel, system: "{{words}}", user: "{{width}}" } as never;
    (designs.scene as { fields: Record<string, unknown> }).fields = {
      title: { title: "title", max: 30, ascii: false, description: "name" },
    };
    const message = problemsOf(input);
    expect(message).toContain("design pixel: must use {{words}}");
    expect(message).toContain("design pixel: must use {{brief}}");
    expect(message).toContain("card words cannot appear in system");
    expect(message).toContain("design scene: title max is over 20");
  });
});

describe("rules and version", () => {
  test("policy can cover words outside the current vocabulary", () => {
    expect(parseFixture().bans).toEqual(["text"]);
    const input = fixtureInput();
    input.contentRules.word_rules.push({ id: "made_up", title: "x", status: "pending", note: "", words: ["volcano"] });
    expect(problemsOf(input)).toBe("");
  });

  test("the version changes with any file", () => {
    const a = parseFixture().version;
    expect(parseFixture().version).toBe(a);
    const input = fixtureInput();
    input.contentRules.word_rules[0]!.note = "updated";
    expect(parseFixture(input).version).not.toBe(a);
  });
});

test("compact image templates reject unknown placeholders at registration", () => {
  const input = fixtureInput();
  const images = input.cardPrompts.images as Record<string, Record<string, unknown>>;
  if (!images.whole) throw Error("Missing whole template");
  images.whole.compact_template = "A tiny {{unknown_secret}} {{grid}}";
  expect(problemsOf(input)).toContain("image whole: unknown {{unknown_secret}}");
});
