// 生成主题（B2-0005 §1.3）：按种子抽卡（确定、不重复、池由数据定义、词不够即报错）、写主题的请求与校验、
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
  type PairingPool,
  type Pool,
  type ThemeDraw,
  themeFieldsOf,
  themeSystemPrompt,
  themesRequest,
  VOCAB,
} from "../../src/server/index.ts";
import { failed, runOrchestrated } from "./support/jobs.ts";
import { textsResult, writtenThemesFor } from "./support/plans.ts";

const pool = (id: string, words: string[]): Pool => ({ id, name: id, words, available: words });
const CHARACTERS: Pool[] = [pool("animal", ["fox", "cat"]), pool("fantasy", ["phoenix"])];
const PAIRINGS: PairingPool[] = [
  { ...pool("prop", ["kite", "castle"]), kind: "object" },
  { ...pool("place", ["castle", "bakery", "beach"]), kind: "scene" },
];

describe("draw", () => {
  test("the same seed gives the same cards; characters and pairings are not repeated within a batch", () => {
    const a = drawThemes(VOCAB.characterPools, VOCAB.pairingPools, 10, 42) ?? [];
    expect(drawThemes(VOCAB.characterPools, VOCAB.pairingPools, 10, 42)).toEqual(a);
    expect(new Set(a.map((d) => d.character.toLowerCase())).size).toBe(10);
    expect(new Set(a.map((d) => d.pairing.toLowerCase())).size).toBe(10);
    expect(drawThemes(VOCAB.characterPools, VOCAB.pairingPools, 10, 43)).not.toEqual(a);
  });

  test("each card takes its pools, words and kind from the data; every pool gets drawn", () => {
    const seen = new Set<string>();
    for (let seed = 0; seed < 30; seed += 1)
      for (const d of drawThemes(CHARACTERS, PAIRINGS, 2, seed) ?? []) {
        const c = CHARACTERS.find((p) => p.id === d.character_pool);
        const p = PAIRINGS.find((q) => q.id === d.pairing_pool);
        expect(c?.available).toContain(d.character);
        expect(p?.available).toContain(d.pairing);
        expect(d.kind).toBe(p?.kind);
        seen.add(d.character_pool).add(d.pairing_pool);
      }
    expect(seen).toEqual(new Set(["animal", "fantasy", "prop", "place"]));
  });

  test("an emptied pool drops out; a word shared by two pools is drawn once; one card too many is null", () => {
    const all = drawThemes(CHARACTERS, PAIRINGS, 3, 1) ?? [];
    expect(new Set(all.map((d) => d.character))).toEqual(new Set(["fox", "cat", "phoenix"]));
    expect(all.filter((d) => d.pairing === "castle")).toHaveLength(1);
    expect(drawThemes(CHARACTERS, PAIRINGS, 4, 1)).toBeNull();
    expect(drawThemes(CHARACTERS, PAIRINGS.slice(0, 1), 3, 1)).toBeNull();
  });
});

const DRAWS: ThemeDraw[] = [
  { character_pool: "animal", character: "fox", pairing_pool: "prop", pairing: "kite", kind: "object" },
  { character_pool: "fantasy", character: "phoenix", pairing_pool: "place", pairing: "bakery", kind: "scene" },
];
const good = {
  themes: [
    { title: "放风筝的狐狸", story_zh: "狐狸在山坡上放风筝", subject_en: "a fox flying a red kite" },
    { title: "面包房的凤凰", story_zh: "凤凰用火苗烤面包", subject_en: "a phoenix baking bread in a bakery" },
  ],
};

describe("request and check", () => {
  test("one request per batch: the cards in order and a schema fixing the count", () => {
    const request = themesRequest(DRAWS, "Write.\n{{bans}}End.", []);
    expect(request.messages.map((m) => m.role)).toEqual(["system", "user"]);
    expect(JSON.parse(request.messages[1]?.content ?? "")).toEqual({
      entries: [
        { character_pool: "animal", character: "fox", pairing: "kite", kind: "object" },
        { character_pool: "fantasy", character: "phoenix", pairing: "bakery", kind: "scene" },
      ],
    });
    expect(request.output).toMatchObject({
      kind: "JSON",
      name: "bead_themes",
      schema: { properties: { themes: { minItems: 2, maxItems: 2 } } },
    });
  });

  test("the system prompt is the template; banned phrases fill {{bans}} as one Never line, none leaves it empty", () => {
    expect(themeSystemPrompt("Write.\n{{bans}}End.", [])).toBe("Write.\nEnd.");
    expect(themeSystemPrompt("Write.\n{{bans}}End.", ["people", "text"])).toBe(
      "Write.\n- Never write about people; text.\nEnd.",
    );
    expect(themesRequest(DRAWS, VOCAB.template, []).messages[0]?.content).toBe(themeSystemPrompt(VOCAB.template, []));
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
    const [fox, phoenix] = good.themes as [(typeof good.themes)[0], (typeof good.themes)[0]];
    // 写法只在提示词里要求：中文名夹英文、两条英文描述相同都照留。
    const loose = checkThemes(DRAWS, {
      themes: [
        { ...fox, title: "UFO 狐狸" },
        { ...phoenix, subject_en: fox.subject_en },
      ],
    });
    expect(loose).toMatchObject({ ok: true, dropped: [] });
    const bad = checkThemes(DRAWS, {
      themes: [fox, { ...phoenix, title: "一".repeat(21), story_zh: "长".repeat(101), subject_en: "a caf\u00e9 bird" }],
    });
    expect(bad.ok && bad.dropped).toEqual([
      {
        index: 1,
        title: "一".repeat(21),
        reasons: [
          "名称 21 字，须 1–20 字",
          "小故事 101 字，须 1–100 字",
          "英文描述只能用英文字符（可读性评审只认英文）",
        ],
      },
    ]);
    const twice = checkThemes(DRAWS, { themes: [fox, { ...phoenix, title: fox.title }] });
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

const DRAW_PARAMS = { character_pools: ["fantasy"], pairing_pools: ["prop"], count: 3 };
const picked = <T extends Pool>(ids: string[], pools: readonly T[]) => pools.filter((p) => ids.includes(p.id));
const drawsFor = (seed: number) =>
  drawThemes(
    picked(DRAW_PARAMS.character_pools, VOCAB.characterPools),
    picked(DRAW_PARAMS.pairing_pools, VOCAB.pairingPools),
    DRAW_PARAMS.count,
    seed,
  ) ?? [];

describe("themes_generate", () => {
  test("one call: N theme items with the drawn pool, character, pairing and kind, the text model, valid against the product", async () => {
    const { output, submitted, steps } = await runOrchestrated(
      themesGenerate,
      { ...DRAW_PARAMS, seed: 5 },
      { children: written },
    );
    expect(submitted.map((c) => [c.callKey, c.type, c.required])).toEqual([["write", "texts.generate", false]]);
    expect(steps).toEqual(["draw", "check"]);
    expect(output.items).toHaveLength(3);
    const draws = drawsFor(5);
    output.items.forEach((item, i) => {
      const d = draws[i] as ThemeDraw;
      expect(item.attributes).toEqual({
        title: `主题${i + 1}`,
        story_zh: `第${i + 1}张卡`,
        subject_en: `a ${d.character} with a ${d.pairing}`,
        kind: "object",
        character_pool: "fantasy",
        character: d.character,
        pairing: d.pairing,
        text_model: "fake-schema",
        vocab_version: VOCAB.version,
      });
      expect(attributeIssuesOf(theme, item.attributes)).toEqual([]);
      expect(theme.validate_content?.(item.content.bytes, item.attributes)).toEqual([]);
      expect(themeFieldsOf(item.content.bytes).character).toBe(d.character);
    });
  });

  test("each generated theme carries a report about itself only: its checks, its card and scope, the model", async () => {
    const { output } = await runOrchestrated(themesGenerate, { ...DRAW_PARAMS, seed: 5 }, { children: written });
    const draws = drawsFor(5);
    const fantasy = VOCAB.characterPools.find((p) => p.id === "fantasy") as Pool;
    output.items.forEach((item, i) => {
      const d = draws[i] as ThemeDraw;
      const bytes = item.report?.bytes;
      if (bytes === undefined) throw new Error("no report");
      expect(reportProblems(bytes)).toEqual([]);
      expect(theme.media.report).toContain(item.report?.media_type);
      const [conclusion, draw, write] = JSON.parse(new TextDecoder().decode(bytes)).blocks;
      expect(conclusion.title).toBe("结论");
      expect(conclusion.blocks[0].title).toBe(`${d.character} + ${d.pairing}（道具） · 合格`);
      expect(conclusion.blocks[0].rows.map((r: { verdict: string }) => r.verdict)).toEqual(Array(3).fill("通过"));
      expect(draw.summary).toBe(`fantasy → ${d.character} · prop → ${d.pairing}（种子 5）`);
      expect(draw.blocks[0].entries).toContain(`${fantasy.name}（fantasy）：可抽 ${fantasy.available.length} 个`);
      expect(write.summary).toBe("fake-schema，推理 low，与同批一起一次写成");
      // 只讲这一件：同批其他卡的角色不出现在它的报告里。
      const text = new TextDecoder().decode(bytes);
      for (const [j, other] of draws.entries()) if (j !== i) expect(text).not.toContain(other.character);
    });
  });

  test("an entry that fails the check is dropped, not rewritten; the others become items", async () => {
    const { output, submitted } = await runOrchestrated(
      themesGenerate,
      { ...DRAW_PARAMS, seed: 5 },
      { children: withLongTitle(1) },
    );
    const draws = drawsFor(5);
    expect(submitted).toHaveLength(1);
    expect(output.items.map((item) => item.attributes.character)).toEqual([draws[0]?.character, draws[2]?.character]);
  });

  test("no entry passing, or an unusable output, fails as THEME_INVALID with the reasons", async () => {
    await expect(
      runOrchestrated(themesGenerate, { count: 1, seed: 1 }, { children: withLongTitle(0) }),
    ).rejects.toMatchObject({
      code: "BEAD_BUS2_THEME_INVALID",
      detail: expect.stringMatching(/^第 1 张（.+ \+ .+）：名称 21 字，须 1–20 字$/),
    });
    await expect(
      runOrchestrated(themesGenerate, { count: 1, seed: 1 }, { children: () => failed("TEXT_OUTPUT_INVALID") }),
    ).rejects.toMatchObject({ code: "BEAD_BUS2_THEME_INVALID" });
  });

  test("a failed text child fails the Job as retryable THEME_WRITE_FAILED; too few words fail before any call", async () => {
    await expect(
      runOrchestrated(themesGenerate, { count: 1, seed: 1 }, { children: () => failed("TEXT_PROVIDER_REJECTED") }),
    ).rejects.toMatchObject({ code: "BEAD_BUS2_THEME_WRITE_FAILED", detail: "write TEXT_PROVIDER_REJECTED" });
    // 取最小的角色池，要比它多一张。
    const smallest = [...VOCAB.characterPools].sort((a, b) => a.available.length - b.available.length)[0] as Pool;
    const size = Math.min(smallest.available.length, 10);
    const { submitted } = await runOrchestrated(
      themesGenerate,
      { character_pools: [smallest.id], count: size, seed: 1 },
      { children: written },
    );
    expect(submitted).toHaveLength(1);
    if (smallest.available.length < 10)
      await expect(
        runOrchestrated(
          themesGenerate,
          { character_pools: [smallest.id], count: size + 1, seed: 1 },
          { children: written },
        ),
      ).rejects.toMatchObject({ code: "BEAD_BUS2_THEME_WORDS_EXHAUSTED" });
  });

  test("parameters: count 1–10 (default 5), pools distinct and known", () => {
    const [c] = VOCAB.characterPools as [Pool];
    const [p] = VOCAB.pairingPools as [PairingPool];
    expect(themesGenerate.params.parse({})).toEqual({ count: 5 });
    expect(themesGenerate.params.safeParse({ count: 11 }).success).toBe(false);
    expect(themesGenerate.params.safeParse({ character_pools: [c.id, c.id] }).success).toBe(false);
    expect(themesGenerate.params.safeParse({ character_pools: [] }).success).toBe(false);
    expect(themesGenerate.params.safeParse({ character_pools: ["no_such_pool"] }).success).toBe(false);
    expect(themesGenerate.params.safeParse({ character_pools: [c.id], pairing_pools: [p.id] }).success).toBe(true);
  });
});
