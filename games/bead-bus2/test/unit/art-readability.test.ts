// 画作可读性（B2-0005 §3.12，RS-16）：标签（真题材在前、干扰项不撞主题）、名次、挑选时认得出优先、属性与报告的
// 「可读性（只记录）」行；存疑不拦截；匹配失败按可否重试分开（可重试 → BEAD_BUS2_READABILITY_FAILED，不可重试 → 抛错）。

import { readFileSync } from "node:fs";
import type { ChildOutcome, ReportDocument } from "@erp4/sdk";
import type { ChildCall } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { artGenerate } from "../../module.ts";
import {
  artSizeByKey,
  assessImage,
  chooseCandidate,
  DISTRACTORS,
  LABEL_PREFIX,
  planInput,
  readabilityLabels,
  readingOf,
} from "../../src/server/index.ts";
import { snowman } from "./support/images.ts";
import { evidence, runOrchestrated, succeeded, themeInput } from "./support/jobs.ts";
import { textsResult, validPlan } from "./support/plans.ts";

const strawberry = () =>
  new Uint8Array(readFileSync(new URL("../fixtures/artworks/subject-strawberry-17x18.png", import.meta.url)));
const SIZE = "s17x18";
const EXPANDED: ChildOutcome = {
  state: "SUCCEEDED",
  job_id: "x",
  result: textsResult(validPlan(planInput({ title: "雪人", subject_en: "a snowman" }, artSizeByKey(SIZE)))),
};

/** `images.match` 的结局：按候选给真题材（第一条标签）的名次——1 为认得出；其余标签平分剩下的概率。 */
const matched =
  (rank: number) =>
  (call: ChildCall): ChildOutcome => {
    const labels = (call.params as { labels: string[] }).labels;
    const probabilities = labels.map((_, i) => (i === 0 ? 0.3 : i < rank ? 0.4 : 0.3 / (labels.length - rank)));
    return { state: "SUCCEEDED", job_id: `job-${call.callKey}`, result: { model: "fake-match", probabilities } };
  };

const run = (
  match: Record<string, ((call: ChildCall) => ChildOutcome) | ChildOutcome>,
  candidates: 1 | 2,
  readability = true,
) => {
  const outcomes: Record<string, ChildOutcome> = {
    expand_1: EXPANDED,
    candidate_1: succeeded("1"),
    candidate_2: succeeded("2"),
  };
  return runOrchestrated(
    artGenerate,
    { size: SIZE, candidates, prompt_strategy: "llm_layered_contrast", readability },
    {
      inputs: { theme: [themeInput()] },
      evidence: [evidence("ev-1", strawberry()), evidence("ev-2", snowman())],
      children: (call) => {
        const given = match[call.callKey] ?? outcomes[call.callKey];
        if (given === undefined) throw new Error(`no outcome for ${call.callKey}`);
        return typeof given === "function" ? given(call) : given;
      },
    },
  );
};
const reportOf = (bytes: Uint8Array | undefined) =>
  JSON.parse(new TextDecoder().decode(bytes ?? new Uint8Array())) as ReportDocument;

describe("labels and readings", () => {
  test("the true subject first, then the distractors that share no content word with it; all distinct and prefixed", () => {
    const labels = readabilityLabels("a white sailboat on blue sea, sandy beach in front, sunny sky");
    expect(labels[0]).toBe(`${LABEL_PREFIX}a white sailboat on blue sea, sandy beach in front, sunny sky`);
    expect(labels).not.toContain(`${LABEL_PREFIX}a sailboat`);
    expect(labels).not.toContain(`${LABEL_PREFIX}a beach`);
    expect(labels).toHaveLength(DISTRACTORS.length - 1);
    expect(new Set(labels).size).toBe(labels.length);
    expect(readabilityLabels("a snowman")).toHaveLength(DISTRACTORS.length + 1);
    expect(() => readabilityLabels("灯塔")).toThrow(/printable ASCII/);
  });

  test("rank = 1 + labels scored above the truth (ties do not count); a wrong length is a platform breach", () => {
    expect(readingOf({ model: "m", probabilities: [0.4, 0.4, 0.2] }, 3)).toEqual({
      rank: 1,
      probability: 0.4,
      labels: 3,
      model: "m",
    });
    expect(readingOf({ model: "m", probabilities: [0.2, 0.5, 0.3] }, 3).rank).toBe(3);
    expect(() => readingOf({ model: "m", probabilities: [1] }, 3)).toThrow(/1 probabilities for 3 labels/);
  });

  test("picking prefers a readable candidate over more colors; without readings the old order holds", () => {
    const a = [assessImage(strawberry(), artSizeByKey(SIZE)), assessImage(snowman(), artSizeByKey(SIZE))];
    expect(chooseCandidate(a)).toBe(1);
    expect(chooseCandidate(a, [true, false])).toBe(0);
    expect(chooseCandidate(a, [true, true])).toBe(1);
  });
});

describe("art_generate with readability", () => {
  test("one optional images.match per admitted candidate with its grid PNG; the readable one is kept and recorded", async () => {
    const { output, submitted } = await run({ readability_1: matched(1), readability_2: matched(3) }, 2);
    const matches = submitted.filter((c) => c.type === "images.match");
    expect(matches.map((c) => [c.callKey, c.required])).toEqual([
      ["readability_1", false],
      ["readability_2", false],
    ]);
    const first = matches[0]?.params as { labels: string[]; image: string } | undefined;
    expect(first?.labels).toEqual(readabilityLabels("a snowman"));
    const [item] = output.items;
    // 草莓 3 色、雪人 4 色：不测可读性时选雪人；草莓认得出、雪人存疑，所以选草莓，原件就是送去匹配的那张网格 PNG。
    expect(item?.attributes).toMatchObject({ colors: 3, readable: "READABLE" });
    expect(Buffer.from(item?.content?.bytes ?? []).toString("base64")).toBe(first?.image);
    const report = reportOf(item?.report?.bytes);
    const conclusion = report.blocks[0] as Extract<ReportDocument["blocks"][number], { kind: "SECTION" }>;
    expect(conclusion.blocks[0]).toMatchObject({
      kind: "TABLE",
      rows: expect.arrayContaining([
        expect.objectContaining({
          metric: "可读性（只记录）",
          verdict: "认得出",
          actual: expect.stringMatching(/^第 1 \/ 24 名，概率 30%/),
        }),
      ]),
    });
    expect(JSON.stringify(report.blocks.at(-1))).toContain("存疑（第 3 / 24 名");
  });

  test("a doubtful single candidate is kept and marked, not failed", async () => {
    const { output } = await run({ readability_1: matched(2) }, 1);
    expect(output.items[0]?.attributes).toMatchObject({ readable: "DOUBTFUL" });
  });

  test("off by default: no match children and no readable attribute", async () => {
    const { output, submitted } = await run({}, 1, false);
    expect(submitted.some((c) => c.type === "images.match")).toBe(false);
    expect(output.items[0]?.attributes).not.toHaveProperty("readable");
  });

  test("a retryable match failure → BEAD_BUS2_READABILITY_FAILED; a non-retryable one is the game's bug", async () => {
    await expect(
      run({ readability_1: { state: "FAILED", job_id: "m", code: "IMAGE_MATCHER_UNAVAILABLE", retryable: true } }, 1),
    ).rejects.toMatchObject({
      code: "BEAD_BUS2_READABILITY_FAILED",
      detail: "readability_1 IMAGE_MATCHER_UNAVAILABLE",
    });
    await expect(
      run({ readability_1: { state: "FAILED", job_id: "m", code: "IMAGE_MATCH_INPUT_INVALID", retryable: false } }, 1),
    ).rejects.toThrow(/not retryable: the game built a bad input/);
  });
});
