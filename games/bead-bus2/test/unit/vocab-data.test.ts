// 灵感词表与禁令（B2-0005 §1.2）：两个数据文件严格校验；只有 banned 的词表规则排除词、只有 banned 的画面禁令进提示词；
// 版本随内容变。用夹具数据测机制，不断言当前文件里各条的状态（状态由用户裁定，随时会改）。
import { describe, expect, test } from "vitest";
import { parseVocabData, THEME_CATEGORIES, VOCAB } from "../../src/server/index.ts";

const empty = () =>
  Object.fromEntries(Object.keys(THEME_CATEGORIES).map((c) => [c, { object: [] as string[], scene: [] as string[] }]));

const words = () => ({
  ...empty(),
  toy: { object: ["kite", "dice"], scene: ["playground"] },
  building: { object: [], scene: ["church", "pagoda"] },
});

const rules = (overrides: { wordStatus?: string; banStatus?: string } = {}) => ({
  word_rules: [
    {
      id: "religion",
      title: "宗教建筑",
      kind: "scene",
      status: overrides.wordStatus ?? "banned",
      note: "",
      words: ["church"],
    },
  ],
  prompt_bans: [
    {
      id: "people",
      title: "人物",
      status: overrides.banStatus ?? "pending",
      note: "",
      en: "people",
      word_rules: [] as string[],
    },
    { id: "text", title: "文字", status: "banned", note: "", en: "text", word_rules: [] as string[] },
  ],
});

describe("data files", () => {
  test("the shipped files parse; every category has words and every word is drawable or under a rule", () => {
    expect(VOCAB.words.length).toBeGreaterThan(0);
    for (const category of Object.keys(THEME_CATEGORIES))
      expect(
        VOCAB.words.some((w) => w.category === category),
        category,
      ).toBe(true);
    expect(VOCAB.version).toMatch(/^[0-9a-f]{12}$/);
  });
});

describe("statuses", () => {
  test("only words under a banned word rule are left out; pending and allowed stay drawable", () => {
    const banned = parseVocabData(words(), rules());
    expect(banned.available.map((w) => w.word)).toEqual(["pagoda", "kite", "dice", "playground"]);
    for (const status of ["pending", "allowed"])
      expect(parseVocabData(words(), rules({ wordStatus: status })).available).toHaveLength(5);
  });

  test("only banned prompt bans are returned, in file order; none banned, none returned", () => {
    expect(parseVocabData(words(), rules()).bans).toEqual(["text"]);
    expect(parseVocabData(words(), rules({ banStatus: "banned" })).bans).toEqual(["people", "text"]);
    const noBans = rules();
    noBans.prompt_bans = noBans.prompt_bans.map((b) => ({ ...b, status: "pending" }));
    expect(parseVocabData(words(), noBans).bans).toEqual([]);
  });

  test("the version changes with the content", () => {
    const a = parseVocabData(words(), rules()).version;
    expect(parseVocabData(words(), rules()).version).toBe(a);
    expect(parseVocabData(words(), rules({ banStatus: "banned" })).version).not.toBe(a);
  });
});

describe("strict checks", () => {
  test("unknown or missing categories and kinds, unknown fields, statuses and untrimmed words are rejected", () => {
    expect(() => parseVocabData({ ...words(), music: { object: [], scene: [] } }, rules())).toThrow();
    const { toy: _toy, ...missing } = words();
    expect(() => parseVocabData(missing, rules())).toThrow();
    expect(() => parseVocabData({ ...words(), toy: { object: [" kite"], scene: [] } }, rules())).toThrow();
    expect(() => parseVocabData(words(), rules({ wordStatus: "maybe" }))).toThrow();
    expect(() => parseVocabData(words(), { ...rules(), extra: [] })).toThrow();
  });

  test("duplicate words, rule words not in the list, a word under two rules and repeated ids are each reported", () => {
    expect(() => parseVocabData({ ...words(), food: { object: ["Kite"], scene: [] } }, rules())).toThrow(
      /word object:kite is listed more than once/,
    );
    const r = rules();
    r.word_rules.push(
      { id: "religion", title: "重复", kind: "scene", status: "pending", note: "", words: ["church"] },
      { id: "made_up", title: "不在词表", kind: "object", status: "pending", note: "", words: ["playground"] },
    );
    const message = (() => {
      try {
        parseVocabData(words(), r);
        return "";
      } catch (e) {
        return (e as Error).message;
      }
    })();
    expect(message).toContain("word rule id religion is repeated");
    expect(message).toContain('word rule religion: "church" is already under word rule religion');
    expect(message).toContain('word rule made_up: object word "playground" is not in the word list');
  });

  test("a banned prompt ban requires its linked word rules to be banned too; unknown links are rejected", () => {
    const linked = (wordStatus: string, link = "religion") => {
      const r = rules({ wordStatus, banStatus: "banned" });
      r.prompt_bans[0] = { ...(r.prompt_bans[0] as (typeof r.prompt_bans)[number]), word_rules: [link] };
      return r;
    };
    expect(() => parseVocabData(words(), linked("banned"))).not.toThrow();
    expect(() => parseVocabData(words(), linked("pending"))).toThrow(
      /prompt ban people is banned but its word rule religion is pending/,
    );
    expect(() => parseVocabData(words(), linked("banned", "nope"))).toThrow(
      /prompt ban people: unknown word rule nope/,
    );
  });
});
