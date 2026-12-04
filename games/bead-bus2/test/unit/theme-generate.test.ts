// 生成主题（B2-0005 §1.3）：按种子抽词（确定、不重复、守题材与类型、词不够即报错）、写主题的请求与校验、
// Job 全程（一轮合格、修正一轮、两轮不合格、子 Job 失败）与产出的主题件合乎产品声明。
import type { ChildOutcome } from "@erp4/sdk";
import { reportProblems } from "@erp4/sdk";
import type { ChildCall } from "@erp4/sdk/testing";
import { attributeIssuesOf } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { theme, themesGenerate } from "../../module.ts";
import {
  checkThemes,
  drawThemes,
  type ThemeWord,
  themeFieldsOf,
  themeSystemPrompt,
  themesRequest,
  VOCAB,
} from "../../src/server/index.ts";
import { failed, runOrchestrated } from "./support/jobs.ts";
import { textsResult, writtenThemesFor } from "./support/plans.ts";

const WORDS: ThemeWord[] = [
  { word: "kite", kind: "object", category: "toy" },
  { word: "dice", kind: "object", category: "toy" },
  { word: "playground", kind: "scene", category: "toy" },
  { word: "rocket", kind: "object", category: "space" },
  { word: "lake", kind: "scene", category: "landscape" },
];

describe("draw", () => {
  test("the same seed gives the same draws; words are not repeated within a batch", () => {
    const a = drawThemes(VOCAB.available, { count: 10 }, 42);
    expect(drawThemes(VOCAB.available, { count: 10 }, 42)).toEqual(a);
    expect(new Set(a?.map((d) => `${d.kind}:${d.word}`)).size).toBe(10);
    expect(drawThemes(VOCAB.available, { count: 10 }, 43)).not.toEqual(a);
  });

  test("draws stay inside the chosen categories and kind, and come from the word list", () => {
    for (let seed = 0; seed < 20; seed += 1) {
      const draws = drawThemes(VOCAB.available, { categories: ["toy", "space"], kind: "object", count: 3 }, seed) ?? [];
      expect(draws).toHaveLength(3);
      for (const d of draws) {
        expect(["toy", "space"]).toContain(d.category);
        expect(d.kind).toBe("object");
        expect(VOCAB.available).toContainEqual(d);
      }
    }
  });

  test("a category with words of one kind only draws that kind; both kinds appear when the kind is open", () => {
    const kinds = new Set<string>();
    for (let seed = 0; seed < 30; seed += 1) {
      for (const d of drawThemes(WORDS, { categories: ["space", "toy"], count: 1 }, seed) ?? []) {
        if (d.category === "space") expect(d.kind).toBe("object");
        kinds.add(`${d.category}:${d.kind}`);
      }
    }
    expect(kinds).toEqual(new Set(["space:object", "toy:object", "toy:scene"]));
  });

  test("the whole pool can be drawn; one more than the pool is null", () => {
    const toyObjects = { categories: ["toy" as const], kind: "object" as const };
    expect(new Set(drawThemes(WORDS, { ...toyObjects, count: 2 }, 1)?.map((d) => d.word))).toEqual(
      new Set(["kite", "dice"]),
    );
    expect(drawThemes(WORDS, { ...toyObjects, count: 3 }, 1)).toBeNull();
    expect(drawThemes(WORDS, { categories: ["space"], kind: "scene", count: 1 }, 1)).toBeNull();
  });
});

const DRAWS = WORDS.slice(0, 2);
const good = {
  themes: [
    { title: "风筝", subject_zh: "红蓝相间的菱形风筝", subject_en: "a red and blue diamond kite" },
    { title: "骰子", subject_zh: "一颗白色骰子", subject_en: "a white die with black dots" },
  ],
};

describe("request and check", () => {
  test("one request per batch: the entries in order, a schema fixing the count, the repair list on the second round", () => {
    const request = themesRequest(DRAWS, null, []);
    expect(request.messages.map((m) => m.role)).toEqual(["system", "user"]);
    expect(JSON.parse(request.messages[1]?.content ?? "")).toEqual({
      entries: [
        { category: "toy", kind: "object", word: "kite" },
        { category: "toy", kind: "object", word: "dice" },
      ],
    });
    expect(request.output).toMatchObject({
      kind: "JSON",
      name: "bead_themes",
      schema: { properties: { themes: { minItems: 2, maxItems: 2 } } },
    });
    expect(JSON.parse(themesRequest(DRAWS, ["第 1 条 title 须 1–20 字"], []).messages[1]?.content ?? "")).toMatchObject(
      {
        repair: ["第 1 条 title 须 1–20 字"],
      },
    );
  });

  test("banned prompt phrases become one Never line in the system prompt; none, no line", () => {
    expect(themeSystemPrompt([])).not.toContain("Never");
    const system = themesRequest(DRAWS, null, ["people", "text, letters or numbers"]).messages[0]?.content ?? "";
    expect(system).toContain("- Never write about people; text, letters or numbers.");
  });

  test("a well-formed batch passes, trimmed", () => {
    const padded = { themes: good.themes.map((t) => ({ ...t, title: ` ${t.title} ` })) };
    expect(checkThemes(DRAWS, padded)).toEqual({ ok: true, themes: good.themes });
  });

  test("wrong count, long names, non-ASCII English and duplicates are each reported", () => {
    expect(checkThemes(DRAWS, { themes: good.themes.slice(0, 1) })).toMatchObject({ ok: false });
    const bad = {
      themes: [
        { title: "一".repeat(21), subject_zh: "风筝", subject_en: "风筝" },
        { title: "一".repeat(21), subject_zh: "风筝", subject_en: "a kite" },
      ],
    };
    const result = checkThemes(DRAWS, bad);
    expect(result.ok).toBe(false);
    const reasons = result.ok ? [] : result.reasons;
    expect(reasons).toEqual(
      expect.arrayContaining([
        expect.stringContaining("第 1 条（kite） title 现 21 字，须 1–20 字"),
        expect.stringContaining("第 1 条（kite） subject_en 只能用可打印 ASCII"),
        "第 2 条 title 与前面的重复",
      ]),
    );
  });
});

const written = (call: ChildCall): ChildOutcome => ({
  state: "SUCCEEDED",
  job_id: "job-t",
  result: textsResult(writtenThemesFor(call.params)),
});

describe("themes_generate", () => {
  test("one round: N theme items with the drawn kind, category and word, the text model, valid against the product", async () => {
    const { output, submitted, steps } = await runOrchestrated(
      themesGenerate,
      { categories: ["toy"], kind: "object", count: 3, seed: 5 },
      { children: written },
    );
    expect(submitted.map((c) => [c.callKey, c.type, c.required])).toEqual([["write_1", "texts.generate", false]]);
    expect(steps).toEqual(["draw", "check_1"]);
    expect(output.items).toHaveLength(3);
    const draws = drawThemes(VOCAB.available, { categories: ["toy"], kind: "object", count: 3 }, 5) ?? [];
    output.items.forEach((item, i) => {
      expect(item.attributes).toEqual({
        title: `主题${i + 1}`,
        subject_zh: `${draws[i]?.word}的画`,
        subject_en: `a picture of ${draws[i]?.word}`,
        kind: "object",
        category: "toy",
        inspiration: draws[i]?.word,
        text_model: "fake-schema",
        vocab_version: VOCAB.version,
      });
      expect(attributeIssuesOf(theme, item.attributes)).toEqual([]);
      expect(theme.validate_content?.(item.content.bytes, item.attributes)).toEqual([]);
      expect(themeFieldsOf(item.content.bytes).inspiration).toBe(draws[i]?.word);
    });
  });

  test("each generated theme carries a report: its checks, what was drawn from how many words, and how it was written", async () => {
    const { output } = await runOrchestrated(
      themesGenerate,
      { categories: ["toy"], kind: "object", count: 3, seed: 5 },
      { children: written },
    );
    const draws = drawThemes(VOCAB.available, { categories: ["toy"], kind: "object", count: 3 }, 5) ?? [];
    const pool = VOCAB.available.filter((w) => w.category === "toy" && w.kind === "object").length;
    output.items.forEach((item, i) => {
      const bytes = item.report?.bytes;
      if (bytes === undefined) throw new Error("no report");
      expect(reportProblems(bytes)).toEqual([]);
      expect(theme.media.report).toContain(item.report?.media_type);
      const report = JSON.parse(new TextDecoder().decode(bytes));
      const [conclusion, draw, write] = report.blocks;
      expect(conclusion.title).toBe("结论");
      expect(conclusion.blocks[0].title).toBe(`灵感词「${draws[i]?.word}」（玩具 · 单物件） · 第 1 轮合格`);
      expect(conclusion.blocks[0].rows.map((r: { verdict: string }) => r.verdict)).toEqual([
        "通过",
        "通过",
        "通过",
        "通过",
      ]);
      expect(draw.summary).toBe(`第 ${i + 1} / 3 条：玩具 → 单物件 → ${draws[i]?.word}（种子 5）`);
      expect(draw.blocks[0].entries).toContain(`范围内可抽 ${pool} 个词（禁用规则下的词已排除）`);
      expect(draw.blocks[1].rows.map((r: { self: string }) => r.self)).toEqual(
        [0, 1, 2].map((j) => (j === i ? "本条" : "")),
      );
      expect(write.summary).toBe("fake-schema，推理 low，整批一次调用，第 1 轮合格");
    });
  });

  test("an invalid first round is repaired once with its reasons", async () => {
    const children = (call: ChildCall): ChildOutcome =>
      call.callKey === "write_1"
        ? { state: "SUCCEEDED", job_id: "job-1", result: textsResult({ themes: [] }) }
        : written(call);
    const { output, submitted } = await runOrchestrated(themesGenerate, { count: 2, seed: 9 }, { children });
    expect(submitted.map((c) => c.callKey)).toEqual(["write_1", "write_2"]);
    const second = submitted[1];
    if (second === undefined) throw new Error("no second round");
    const user = JSON.parse((second.params as { messages: { content: string }[] }).messages[1]?.content ?? "");
    expect(user.repair).toEqual([expect.stringContaining("结构不合")]);
    expect(output.items).toHaveLength(2);
    const report = JSON.parse(new TextDecoder().decode(output.items[0]?.report?.bytes));
    expect(report.blocks[0].blocks[0].title).toMatch(/修正后第 2 轮合格$/);
    expect(report.blocks[2].summary).toMatch(/1 轮不合格后修正$/);
    expect(report.blocks[2].blocks.at(-1)).toMatchObject({
      title: "不合格的轮（整批）",
      entries: [expect.stringMatching(/^第 1 轮：结构不合/)],
    });
  });

  test("an unusable output counts as an invalid round; two invalid rounds fail with both rounds' reasons", async () => {
    const children = (): ChildOutcome => failed("TEXT_OUTPUT_INVALID");
    await expect(runOrchestrated(themesGenerate, { count: 1, seed: 1 }, { children })).rejects.toMatchObject({
      code: "BEAD_BUS2_THEME_INVALID",
      detail: expect.stringMatching(/write_1：.*\nwrite_2：/),
    });
  });

  test("a failed text child fails the Job as retryable THEME_WRITE_FAILED; too few words fail before any call", async () => {
    await expect(
      runOrchestrated(themesGenerate, { count: 1, seed: 1 }, { children: () => failed("TEXT_PROVIDER_REJECTED") }),
    ).rejects.toMatchObject({ code: "BEAD_BUS2_THEME_WRITE_FAILED", detail: "write_1 TEXT_PROVIDER_REJECTED" });
    // 取词表里一个词少于 10 个的「题材 × 类型」，要比它多一条。
    const pools = new Map<string, number>();
    for (const w of VOCAB.available)
      pools.set(`${w.category}:${w.kind}`, (pools.get(`${w.category}:${w.kind}`) ?? 0) + 1);
    const [pool, size] = [...pools].find(([, n]) => n < 10) ?? [];
    if (pool === undefined || size === undefined) throw new Error("no small pool in the word list");
    const [category, kind] = pool.split(":");
    const { submitted } = await runOrchestrated(
      themesGenerate,
      { categories: [category], kind, count: size, seed: 1 },
      { children: written },
    );
    expect(submitted).toHaveLength(1);
    await expect(
      runOrchestrated(
        themesGenerate,
        { categories: [category], kind, count: size + 1, seed: 1 },
        { children: written },
      ),
    ).rejects.toMatchObject({ code: "BEAD_BUS2_THEME_WORDS_EXHAUSTED" });
  });

  test("parameters: count 1–10 (default 5), categories distinct, kind optional", () => {
    expect(themesGenerate.params.parse({})).toEqual({ count: 5 });
    expect(themesGenerate.params.safeParse({ count: 11 }).success).toBe(false);
    expect(themesGenerate.params.safeParse({ categories: ["toy", "toy"] }).success).toBe(false);
    expect(themesGenerate.params.safeParse({ categories: [] }).success).toBe(false);
    expect(themesGenerate.params.safeParse({ kind: "object", categories: ["food"] }).success).toBe(true);
  });
});
