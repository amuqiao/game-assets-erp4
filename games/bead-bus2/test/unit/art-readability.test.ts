// 评审 · 可读性（B2-0005 §3.12）：标签（真题材在前、干扰项不撞画面）、名次与报告；接进付费出画的用例在
// chains/pixel-openai/jobs.test.ts。
import { describe, expect, test } from "vitest";
import { DISTRACTORS, LABEL_PREFIX, readabilityLabels, readingOf } from "../../src/server/index.ts";

describe("labels and readings", () => {
  test("the true subject first, then the distractors that share no content word with it; all distinct and prefixed", () => {
    const labels = readabilityLabels("a white sailboat on blue sea, sandy beach in front, sunny sky");
    expect(labels?.[0]).toBe(`${LABEL_PREFIX}a white sailboat on blue sea, sandy beach in front, sunny sky`);
    expect(labels).not.toContain(`${LABEL_PREFIX}a sailboat`);
    expect(labels).not.toContain(`${LABEL_PREFIX}a beach`);
    expect(labels).toHaveLength(DISTRACTORS.length - 1);
    expect(new Set(labels).size).toBe(labels?.length);
    expect(readabilityLabels("a snowman")).toHaveLength(DISTRACTORS.length + 1);
    // 三个字母的词也算：主角是猫时，干扰项「a cat」不能和真题材抢第一。
    expect(readabilityLabels("a cat in boots bowing at a gate")).not.toContain(`${LABEL_PREFIX}a cat`);
    // 题材不是英文（如手写的中文签）就没有标签，评审记为未测。
    expect(readabilityLabels("灯塔")).toBeNull();
  });

  test("rank = 1 + labels scored above the truth (ties do not count); a wrong length is a platform breach", () => {
    expect(readingOf({ model: "m", probabilities: [0.4, 0.4, 0.2] }, ["t", "a", "b"])).toMatchObject({
      status: "MEASURED",
      rank: 1,
      probability: 0.4,
      labels: 3,
      model: "m",
    });
    expect(readingOf({ model: "m", probabilities: [0.2, 0.5, 0.3] }, ["t", "a", "b"]).rank).toBe(3);
    expect(() => readingOf({ model: "m", probabilities: [1] }, ["t", "a", "b"])).toThrow(
      /1 probabilities for 3 labels/,
    );
  });

  test("the report keeps the most likely labels without the prefix, and the truth even when it ranks below them", () => {
    const labels = ["truth", "a", "b", "c", "d", "e", "f"].map((l) => `${LABEL_PREFIX}${l}`);
    const top = readingOf({ model: "m", probabilities: [0.05, 0.3, 0.25, 0.2, 0.1, 0.06, 0.04] }, labels).top;
    expect(top.map((s) => s.label)).toEqual(["a", "b", "c", "d", "e", "truth"]);
    expect(top.filter((s) => s.truth).map((s) => s.label)).toEqual(["truth"]);
    // 同分时真题材排在前面（名次只数概率更高的）。
    const tied = readingOf({ model: "m", probabilities: [0.5, 0.5] }, [`${LABEL_PREFIX}truth`, `${LABEL_PREFIX}a`]);
    expect(tied.top.map((s) => s.label)).toEqual(["truth", "a"]);
  });
});
