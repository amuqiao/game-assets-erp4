// 角色卡的数据文件（B2-0005 §1.2）：池由数据定义、严格校验；只有 banned 的词表规则排除词（按词在所有池里匹配）、只有
// banned 的画面禁令进提示词；模板只认一个 `{{bans}}`；版本随内容变。用夹具数据测机制，不断言当前文件里各条的状态。
import { describe, expect, test } from "vitest";
import { parseVocabData, VOCAB } from "../../src/server/index.ts";

const characters = () => ({
  animal: { name: "普通动物", words: ["fox", "cat"] },
  fantasy: { name: "幻想生物", words: ["phoenix"] },
});
const pairings = () => ({
  prop: { name: "道具", kind: "object", words: ["kite", "dice"] },
  place: { name: "场景", kind: "scene", words: ["church", "playground"] },
});
const TEMPLATE = "Write cards.\n{{bans}}Examples.";

const rules = (overrides: { wordStatus?: string; banStatus?: string } = {}) => ({
  word_rules: [
    { id: "religion", title: "宗教建筑", status: overrides.wordStatus ?? "banned", note: "", words: ["church", "cat"] },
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

const parse = (c: unknown = characters(), p: unknown = pairings(), r: unknown = rules(), t = TEMPLATE) =>
  parseVocabData(c, p, r, t);

const problemsOf = (run: () => unknown): string => {
  try {
    run();
    return "";
  } catch (e) {
    return (e as Error).message;
  }
};

describe("data files", () => {
  test("the shipped files parse: at least one character pool and one pairing pool, each with drawable words", () => {
    expect(VOCAB.characterPools.length).toBeGreaterThan(0);
    expect(VOCAB.pairingPools.length).toBeGreaterThan(0);
    for (const pool of [...VOCAB.characterPools, ...VOCAB.pairingPools])
      expect(pool.available.length, pool.id).toBeGreaterThan(0);
    expect(VOCAB.version).toMatch(/^[0-9a-f]{12}$/);
  });
});

describe("pools and statuses", () => {
  test("pools come from the data in file order, with their names and kinds", () => {
    const vocab = parse();
    expect(vocab.characterPools.map((p) => [p.id, p.name])).toEqual([
      ["animal", "普通动物"],
      ["fantasy", "幻想生物"],
    ]);
    expect(vocab.pairingPools.map((p) => [p.id, p.kind])).toEqual([
      ["prop", "object"],
      ["place", "scene"],
    ]);
  });

  test("a new pool is just another entry in the file", () => {
    const vocab = parse({ ...characters(), dinosaur: { name: "恐龙", words: ["t-rex"] } });
    expect(vocab.characterPools.map((p) => p.id)).toEqual(["animal", "fantasy", "dinosaur"]);
  });

  test("words under a banned rule are left out in every pool; pending and allowed stay drawable", () => {
    const banned = parse();
    expect(banned.characterPools[0]?.available).toEqual(["fox"]);
    expect(banned.pairingPools[1]?.available).toEqual(["playground"]);
    for (const status of ["pending", "allowed"]) {
      const vocab = parse(undefined, undefined, rules({ wordStatus: status }));
      expect(vocab.characterPools[0]?.available).toEqual(["fox", "cat"]);
      expect(vocab.pairingPools[1]?.available).toEqual(["church", "playground"]);
    }
  });

  test("only banned prompt bans are returned, in file order; none banned, none returned", () => {
    expect(parse().bans).toEqual(["text"]);
    expect(parse(undefined, undefined, rules({ banStatus: "banned" })).bans).toEqual(["people", "text"]);
    const noBans = rules();
    noBans.prompt_bans = noBans.prompt_bans.map((b) => ({ ...b, status: "pending" }));
    expect(parse(undefined, undefined, noBans).bans).toEqual([]);
  });

  test("the version changes with any of the four files", () => {
    const a = parse().version;
    expect(parse().version).toBe(a);
    expect(parse(undefined, undefined, rules({ banStatus: "banned" })).version).not.toBe(a);
    expect(parse({ ...characters(), extra: { name: "x", words: ["y"] } }).version).not.toBe(a);
    expect(parse(undefined, undefined, undefined, `${TEMPLATE} More.`).version).not.toBe(a);
  });
});

describe("strict checks", () => {
  test("bad pool ids, empty pools, unknown kinds, unknown fields, statuses and untrimmed words are rejected", () => {
    expect(() => parse({ ...characters(), "Big Cats": { name: "x", words: ["lion"] } })).toThrow();
    expect(() => parse({ ...characters(), empty: { name: "x", words: [] } })).toThrow();
    expect(() => parse(undefined, { ...pairings(), job: { name: "x", kind: "costume", words: ["hat"] } })).toThrow();
    expect(() => parse({ animal: { name: "x", words: ["fox"], note: "" } })).toThrow();
    expect(() => parse({ animal: { name: "x", words: [" fox"] } })).toThrow();
    expect(() => parse(undefined, undefined, rules({ wordStatus: "maybe" }))).toThrow();
    expect(() => parse(undefined, undefined, { ...rules(), extra: [] })).toThrow();
    expect(problemsOf(() => parse({}))).toContain("characters.json has no pool");
  });

  test("duplicate words, shared pool ids, unknown rule words and repeated ids are reported", () => {
    expect(problemsOf(() => parse({ animal: { name: "x", words: ["fox", "Fox"] } }))).toContain(
      'pool animal: word "fox" is listed more than once',
    );
    expect(problemsOf(() => parse({ prop: { name: "x", words: ["fox"] } }))).toContain(
      "pool id prop is used by both files",
    );
    const r = rules();
    r.word_rules.push(
      { id: "religion", title: "重复", status: "pending", note: "", words: ["church", "Church"] },
      { id: "made_up", title: "不在池里", status: "pending", note: "", words: ["volcano"] },
    );
    const message = problemsOf(() => parse(undefined, undefined, r));
    expect(message).toContain("word rule id religion is repeated");
    expect(message).toContain('word rule religion: "church" is listed more than once');
    expect(message).toContain('word rule made_up: "volcano" is not in any pool');
  });

  test("a word may sit under several rules; any banned one leaves it out", () => {
    const r = rules({ wordStatus: "pending" });
    r.word_rules.push({ id: "plain", title: "平淡", status: "banned", note: "", words: ["church"] });
    expect(parse(undefined, undefined, r).pairingPools[1]?.available).toEqual(["playground"]);
  });

  test("a banned prompt ban requires its linked word rules to be banned too; unknown links are rejected", () => {
    const linked = (wordStatus: string, link = "religion") => {
      const r = rules({ wordStatus, banStatus: "banned" });
      r.prompt_bans[0] = { ...(r.prompt_bans[0] as (typeof r.prompt_bans)[number]), word_rules: [link] };
      return r;
    };
    expect(() => parse(undefined, undefined, linked("banned"))).not.toThrow();
    expect(() => parse(undefined, undefined, linked("pending"))).toThrow(
      /prompt ban people is banned but its word rule religion is pending/,
    );
    expect(() => parse(undefined, undefined, linked("banned", "nope"))).toThrow(
      /prompt ban people: unknown word rule nope/,
    );
  });

  test("the template needs exactly one {{bans}} and no other placeholder", () => {
    for (const t of ["no placeholder", "{{bans}} {{bans}}", "{{bans}} {{pools}}"])
      expect(problemsOf(() => parse(undefined, undefined, undefined, t))).toContain("picture-prompt.md must contain");
  });
});
