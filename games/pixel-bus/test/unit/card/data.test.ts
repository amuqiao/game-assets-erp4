import { describe, expect, test } from "vitest";
import { parseContentRules } from "../../../src/server/card/index.ts";

// 小而完整的一份规则，测机制，不依赖当前数据文件里的词。
const fixture = () => ({
  word_rules: [{ id: "religion", title: "宗教建筑", status: "banned", note: "", words: ["a church"] }],
  prompt_bans: [
    { id: "text", title: "文字", status: "banned", note: "", en: "text", word_rules: ["religion"] },
    { id: "people", title: "人物", status: "pending", note: "", en: "people", word_rules: [] },
  ],
});

describe("content rules", () => {
  test("only banned phrases take effect, and words outside the vocabulary are allowed", () => {
    expect(parseContentRules(fixture()).bans).toEqual(["text"]);
    const input = fixture();
    input.word_rules.push({ id: "made_up", title: "x", status: "pending", note: "", words: ["volcano"] });
    expect(parseContentRules(input).wordRules).toHaveLength(2);
  });

  test("repeated ids and words, unknown references and unmatched bans are all reported", () => {
    const input = fixture();
    input.word_rules = input.word_rules.map((r) => ({ ...r, status: "pending" }));
    input.word_rules.push({ id: "religion", title: "x", status: "pending", note: "", words: ["Fox", "fox"] });
    input.prompt_bans = input.prompt_bans.map((b) => (b.id === "people" ? { ...b, word_rules: ["missing"] } : b));
    expect(() => parseContentRules(input)).toThrow(
      /religion is repeated[\s\S]*listed more than once[\s\S]*is banned but its word rule[\s\S]*unknown word rule missing/,
    );
  });
});
