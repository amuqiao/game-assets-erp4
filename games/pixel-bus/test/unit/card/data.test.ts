// 卡池数据（B2-0005 §1.1、§1.2）：词表文件、卡池结构、美术设计配置与内容规则严格校验，不合即报出全部问题；只有 banned 的
// 词抽不到、只有 banned 的画面禁令进提示词；版本随任一文件变。
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { CARDS } from "../../../src/server/card/index.ts";
import { fixtureInput, parseFixture, problemsOf } from "./fixture.ts";

describe("shipped data", () => {
  test("parses, every slot can draw, and the version is a short hash", () => {
    for (const slot of CARDS.slots)
      expect(
        slot.pools.some((p) => (CARDS.pools.get(p.key)?.available.length ?? 0) > 0),
        slot.key,
      ).toBe(true);
    expect(CARDS.slots.filter((s) => s.names_item)).toHaveLength(1);
    expect(CARDS.version).toMatch(/^[0-9a-f]{12}$/);
  });
});

describe("pools README", () => {
  test("the index lists exactly the pool files in the directory", () => {
    const dir = new URL("../../../src/server/data/pools/", import.meta.url);
    const files = readdirSync(dir).filter((f) => f.endsWith(".txt"));
    const rows = [...readFileSync(new URL("README.md", dir), "utf8").matchAll(/^\| `([^`]+)\.txt` \| ([^|]+?) \|/gm)];
    expect(rows.map((m) => `${m[1]}.txt`).sort()).toEqual(files.sort());
    // 「中文名」列与文件头的 # title: 相同
    for (const [, key, title] of rows) expect(CARDS.pools.get(key as string)?.title, key).toBe(title);
  });
});

describe("pool files", () => {
  test("header, words and banned words", () => {
    const data = parseFixture();
    const animals = data.pools.get("animals");
    expect(animals).toMatchObject({ source: "Wikidata", license: "CC0", words: ["fox", "cat", "church mouse"] });
    // 规则按整词匹配：a church 被禁，church mouse 不受影响
    expect(data.pools.get("places")?.available).toEqual(["a beach"]);
    expect(data.pools.get("animals")?.available).toHaveLength(3);
  });

  test("bad lines are reported with file and line", () => {
    const input = fixtureInput();
    input.pools.roles = "# source: GAERP\n# license: 自有\nking\n king\nchef;cook\nKing\n# note: late\n";
    const message = problemsOf(input);
    expect(message).toContain('pools/roles.txt:4: " king" is not trimmed ASCII');
    expect(message).toContain('pools/roles.txt:5: "chef;cook" contains ";" or "="');
    expect(message).toContain('pools/roles.txt: "king" is listed more than once');
    expect(message).toContain("pools/roles.txt:7: header lines must come before the words");
  });

  test("a pool needs source and license, words and a slot that uses it", () => {
    const input = fixtureInput();
    input.pools.roles = "king\n";
    input.pools.unused = "# title: x\n# source: GAERP\n# license: 自有\nx\n";
    const message = problemsOf(input);
    expect(message).toContain('pools/roles.txt: header needs "# title:", "# source:" and "# license:"');
    expect(message).toContain("pools/unused.txt: no slot uses it");
  });
});

describe("structure", () => {
  test("unknown pools and tiers, two naming slots and a none on the naming slot are rejected", () => {
    const input = fixtureInput();
    input.cardPools.slots.push({
      key: "extra",
      tier: "nowhere",
      title: "x",
      names_item: true,
      none_weight: 1,
      pools: { nope: 1 },
    });
    const message = problemsOf(input);
    expect(message).toContain("slot extra: unknown tier nowhere");
    expect(message).toContain("slot extra: unknown pool nope");
    expect(message).toContain("exactly one slot must have names_item, found 2");
    expect(message).toContain("slot extra: names_item cannot be none");
  });

  test("unknown fields fail the parse", () => {
    const input = fixtureInput();
    (input.cardPools.slots[0] as Record<string, unknown>).weight = 3;
    expect(problemsOf(input)).not.toBe("");
  });
});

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
  test("only banned prompt bans are returned; rule words must be in some pool", () => {
    expect(parseFixture().bans).toEqual(["text"]);
    const input = fixtureInput();
    input.contentRules.word_rules.push({ id: "made_up", title: "x", status: "pending", note: "", words: ["volcano"] });
    expect(problemsOf(input)).toContain('word rule made_up: "volcano" is not in any pool');
  });

  test("the version changes with any file", () => {
    const a = parseFixture().version;
    expect(parseFixture().version).toBe(a);
    const input = fixtureInput();
    input.pools.roles = `${input.pools.roles}pirate\n`;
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
