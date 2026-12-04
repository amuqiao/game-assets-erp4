// 评审 · 可读性（B2-0005 §3.12，RS-16）：标签（真题材在前、干扰项不撞主题）、名次、属性与报告的「可读性（评审，只记录）」
// 行；评审与生图解耦：开关开或关、读数如何、子 Job 成败，选中的候选、原件与其余属性都一样；没测成记为「未测」。

import { readFileSync } from "node:fs";
import type { ChildOutcome, ReportDocument } from "@erp4/sdk";
import type { ChildCall } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { artGenerate } from "../../module.ts";
import {
  artSizeByKey,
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
  result: textsResult(
    validPlan(planInput({ title: "雪人", subject_en: "a snowman", kind: "object" }, artSizeByKey(SIZE))),
  ),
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
    // 三个字母的词也算：主角是猫时，干扰项「a cat」不能和真题材抢第一。
    expect(readabilityLabels("a cat in boots bowing at a gate")).not.toContain(`${LABEL_PREFIX}a cat`);
    expect(() => readabilityLabels("灯塔")).toThrow(/printable ASCII/);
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

const failed = (code: string, retryable: boolean): ChildOutcome => ({ state: "FAILED", job_id: "m", code, retryable });

describe("art_generate reviews readability", () => {
  test("one optional images.match per admitted candidate with its grid PNG, labels from the theme; readings recorded", async () => {
    const { output, submitted } = await run({ readability_1: matched(1), readability_2: matched(3) }, 2);
    const matches = submitted.filter((c) => c.type === "images.match");
    expect(matches.map((c) => [c.callKey, c.required])).toEqual([
      ["readability_1", false],
      ["readability_2", false],
    ]);
    const second = matches[1]?.params as { labels: string[]; image: string } | undefined;
    expect(second?.labels).toEqual(readabilityLabels("a snowman"));
    const [item] = output.items;
    // 草莓 3 色、雪人 4 色：按颜色数选雪人；雪人存疑也照选（评审不参与挑选），原件就是送去匹配的那张网格 PNG。
    expect(item?.attributes).toMatchObject({ colors: 4, readable: "DOUBTFUL" });
    expect(Buffer.from(item?.content?.bytes ?? []).toString("base64")).toBe(second?.image);
    const report = reportOf(item?.report?.bytes);
    const conclusion = report.blocks[0] as Extract<ReportDocument["blocks"][number], { kind: "SECTION" }>;
    expect(conclusion.blocks[0]).toMatchObject({
      kind: "TABLE",
      rows: expect.arrayContaining([
        expect.objectContaining({
          metric: "可读性（评审，只记录）",
          verdict: "存疑",
          actual: expect.stringMatching(/^第 3 \/ 24 名，概率 30%/),
        }),
      ]),
    });
    // 挑选图悬停里带各候选的可读性；⑧ 画出选中候选最像的几条标签，真题材高亮。
    expect(JSON.stringify(report.blocks.at(-2))).toContain("可读性：认得出，第 1 / 24 名");
    const review = report.blocks.at(-1) as Extract<ReportDocument["blocks"][number], { kind: "SECTION" }>;
    expect(review).toMatchObject({ title: "⑧ 评审 · 可读性", summary: expect.stringContaining("不参与准入与挑选") });
    expect(review.blocks[0]).toMatchObject({
      kind: "CHART",
      series: [{ name: "干扰题材" }, { name: "真题材", emphasis: "HIGHLIGHT", points: [{ y: "a snowman" }] }],
    });
  });

  test("decoupled: off, any readings, or failed matches leave the chosen artwork and its other attributes unchanged", async () => {
    const outcomes = [
      await run({}, 2, false),
      await run({ readability_1: matched(1), readability_2: matched(3) }, 2),
      await run({ readability_1: matched(3), readability_2: matched(1) }, 2),
      await run(
        {
          readability_1: failed("IMAGE_MATCHER_UNAVAILABLE", true),
          readability_2: failed("IMAGE_MATCH_INPUT_INVALID", false),
        },
        2,
      ),
    ];
    const artworkOf = ({ output }: (typeof outcomes)[number]) => {
      const item = output.items[0];
      const { readable: _readable, ...attributes } = item?.attributes ?? {};
      return { bytes: Buffer.from(item?.content?.bytes ?? []).toString("base64"), attributes };
    };
    const [off, ...on] = outcomes.map(artworkOf);
    for (const other of on) expect(other).toEqual(off);
    expect(outcomes.map(({ output }) => output.items[0]?.attributes.readable)).toEqual([
      undefined,
      "DOUBTFUL",
      "READABLE",
      undefined,
    ]);
  });

  test("a failed match is recorded as unmeasured with its reason; the artwork is still produced", async () => {
    const { output } = await run({ readability_1: failed("IMAGE_MATCHER_UNAVAILABLE", true) }, 1);
    const [item] = output.items;
    expect(item?.attributes).not.toHaveProperty("readable");
    const conclusion = reportOf(item?.report?.bytes).blocks[0] as Extract<
      ReportDocument["blocks"][number],
      { kind: "SECTION" }
    >;
    expect(conclusion.blocks[0]).toMatchObject({
      rows: expect.arrayContaining([
        expect.objectContaining({ verdict: "未测", actual: expect.stringContaining("./run.sh models") }),
      ]),
    });
  });

  test("switched off it submits no match and records nothing", async () => {
    const { output, submitted } = await run({}, 1, false);
    expect(submitted.some((c) => c.type === "images.match")).toBe(false);
    expect(output.items[0]?.attributes).not.toHaveProperty("readable");
  });
});
