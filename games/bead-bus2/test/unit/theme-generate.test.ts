// 生成主题（B2-0005 §1.3）：按种子抽词（确定、不重复、守题材与类型、词不够即报错）、写主题的请求与校验、
// Job 全程（全部合格、过滤不合格的条、一条不剩、子 Job 失败）与产出的主题件合乎产品声明。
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
  test("one request per batch: the entries in order and a schema fixing the count", () => {
    const request = themesRequest(DRAWS, []);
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
  });

  test("banned prompt phrases become one Never line in the system prompt; none, no line", () => {
    expect(themeSystemPrompt([])).not.toContain("Never");
    const system = themesRequest(DRAWS, ["people", "text, letters or numbers"]).messages[0]?.content ?? "";
    expect(system).toContain("- Never write about people; text, letters or numbers.");
  });

  test("a well-formed batch keeps every entry, trimmed", () => {
    const padded = { themes: good.themes.map((t) => ({ ...t, title: ` ${t.title} ` })) };
    expect(checkThemes(DRAWS, padded)).toEqual({
      ok: true,
      kept: good.themes.map((theme, index) => ({ index, theme })),
      dropped: [],
    });
  });

  test("too long, non-English English, or a repeated name is dropped; the writing style is not checked", () => {
    const [kite, dice] = good.themes as [(typeof good.themes)[0], (typeof good.themes)[0]];
    // 写法只在提示词里要求：中文名夹英文、两条英文描述相同都照留。
    const loose = checkThemes(DRAWS, {
      themes: [
        { ...kite, title: "UFO 风筝" },
        { ...dice, subject_en: kite.subject_en },
      ],
    });
    expect(loose).toMatchObject({ ok: true, dropped: [] });
    const bad = checkThemes(DRAWS, {
      themes: [kite, { ...dice, title: "一".repeat(21), subject_en: "a caf\u00e9 die" }],
    });
    expect(bad.ok && bad.dropped).toEqual([
      {
        index: 1,
        title: "一".repeat(21),
        reasons: ["名称 21 字，须 1–20 字", "英文描述只能用英文字符（可读性评审只认英文）"],
      },
    ]);
    const twice = checkThemes(DRAWS, { themes: [kite, { ...dice, title: kite.title }] });
    expect(twice.ok && twice.kept.map((k) => k.index)).toEqual([0]);
    expect(twice.ok && twice.dropped[0]?.reasons).toEqual(["名称与同批前面的重复"]);
  });

  test("a batch of the wrong shape is unusable as a whole", () => {
    expect(checkThemes(DRAWS, { themes: good.themes.slice(0, 1) })).toMatchObject({
      ok: false,
      reasons: [expect.stringMatching(/^结构不合/)],
    });
  });
});

const written = (call: ChildCall): ChildOutcome => ({
  state: "SUCCEEDED",
  job_id: "job-t",
  result: textsResult(writtenThemesFor(call.params)),
});

/** 同 written，但第 `bad` 条（从 0 数）的名称超长。 */
const withLongTitle =
  (bad: number) =>
  (call: ChildCall): ChildOutcome => {
    const out = writtenThemesFor(call.params);
    return {
      state: "SUCCEEDED",
      job_id: "job-t",
      result: textsResult({ themes: out.themes.map((t, i) => (i === bad ? { ...t, title: "长".repeat(21) } : t)) }),
    };
  };

const DRAW_PARAMS = { categories: ["toy" as const], kind: "object" as const, count: 3 };

describe("themes_generate", () => {
  test("one call: N theme items with the drawn kind, category and word, the text model, valid against the product", async () => {
    const { output, submitted, steps } = await runOrchestrated(
      themesGenerate,
      { ...DRAW_PARAMS, seed: 5 },
      { children: written },
    );
    expect(submitted.map((c) => [c.callKey, c.type, c.required])).toEqual([["write", "texts.generate", false]]);
    expect(steps).toEqual(["draw", "check"]);
    expect(output.items).toHaveLength(3);
    const draws = drawThemes(VOCAB.available, DRAW_PARAMS, 5) ?? [];
    output.items.forEach((item, i) => {
      expect(item.attributes).toEqual({
        title: `主题${i + 1}`,
        subject_zh: `第${i + 1}幅画`,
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

  test("each generated theme carries a report about itself only: its checks, its draw and scope, the model", async () => {
    const { output } = await runOrchestrated(themesGenerate, { ...DRAW_PARAMS, seed: 5 }, { children: written });
    const draws = drawThemes(VOCAB.available, DRAW_PARAMS, 5) ?? [];
    const pool = VOCAB.available.filter((w) => w.category === "toy" && w.kind === "object").length;
    output.items.forEach((item, i) => {
      const bytes = item.report?.bytes;
      if (bytes === undefined) throw new Error("no report");
      expect(reportProblems(bytes)).toEqual([]);
      expect(theme.media.report).toContain(item.report?.media_type);
      const [conclusion, draw, write] = JSON.parse(new TextDecoder().decode(bytes)).blocks;
      expect(conclusion.title).toBe("结论");
      expect(conclusion.blocks[0].title).toBe(`灵感词「${draws[i]?.word}」（玩具 · 单物件） · 合格`);
      expect(conclusion.blocks[0].rows.map((r: { verdict: string }) => r.verdict)).toEqual(Array(3).fill("通过"));
      expect(draw.summary).toBe(`玩具 → 单物件 → ${draws[i]?.word}（种子 5）`);
      expect(draw.blocks).toHaveLength(1);
      expect(draw.blocks[0].entries).toContain(`范围内可抽 ${pool} 个词（禁用规则下的词已排除）`);
      expect(write.summary).toBe("fake-schema，推理 low，与同批一起一次写成");
      // 只讲这一件：同批其他件的词不出现在它的报告里。
      const text = new TextDecoder().decode(bytes);
      for (const [j, d] of draws.entries()) if (j !== i) expect(text).not.toContain(`「${d.word}」`);
    });
  });

  test("an entry that fails the check is dropped, not rewritten; the others become items", async () => {
    const { output, submitted } = await runOrchestrated(
      themesGenerate,
      { ...DRAW_PARAMS, seed: 5 },
      { children: withLongTitle(1) },
    );
    const draws = drawThemes(VOCAB.available, DRAW_PARAMS, 5) ?? [];
    expect(submitted).toHaveLength(1);
    expect(output.items.map((item) => item.attributes.inspiration)).toEqual([draws[0]?.word, draws[2]?.word]);
  });

  test("no entry passing, or an unusable output, fails as THEME_INVALID with the reasons", async () => {
    await expect(
      runOrchestrated(themesGenerate, { count: 1, seed: 1 }, { children: withLongTitle(0) }),
    ).rejects.toMatchObject({
      code: "BEAD_BUS2_THEME_INVALID",
      detail: expect.stringMatching(/^第 1 条（.+）：名称 21 字，须 1–20 字$/),
    });
    await expect(
      runOrchestrated(themesGenerate, { count: 1, seed: 1 }, { children: () => failed("TEXT_OUTPUT_INVALID") }),
    ).rejects.toMatchObject({ code: "BEAD_BUS2_THEME_INVALID" });
  });

  test("a failed text child fails the Job as retryable THEME_WRITE_FAILED; too few words fail before any call", async () => {
    await expect(
      runOrchestrated(themesGenerate, { count: 1, seed: 1 }, { children: () => failed("TEXT_PROVIDER_REJECTED") }),
    ).rejects.toMatchObject({ code: "BEAD_BUS2_THEME_WRITE_FAILED", detail: "write TEXT_PROVIDER_REJECTED" });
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
