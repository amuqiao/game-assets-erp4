// 主题与画作的 Job（B2-0004、B2-0005 §1、§3、§6，R36）：登记主题与预设、买 candidates 张挑 1（默认 1，R46；每张一个可选生图
// 子 Job、按预设尺寸的提示词与画布、步骤 assess、按「颜色数 → 保真分 → 序号」挑选、报告；1 张时不挑、准入不过即失败）、
// 买不到与花费不明、都不准入时逐张写明、凭证据重选、原件校验（规范 PNG、尺寸、透明规则、属性与特征一致）与确定性。

import { readFileSync } from "node:fs";
import { type ChildOutcome, REPORT_MEDIA_TYPE, type ReportDocument } from "@erp4/sdk";
import { encodePng } from "@erp4/sdk/png";
import { attributeIssuesOf } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { artGenerate, artSelect, artwork, beadBus2Game, theme, themeRecord } from "../../module.ts";
import {
  artSizeByKey,
  artworkAttributes,
  artworkPng,
  EXPAND_VERSION,
  planInput,
  readArtworkPng,
  THEME_PRESETS,
  ThemeRecordParams,
  textureOf,
  VOCAB,
  validateArtworkContent,
  validateThemeContent,
} from "../../src/server/index.ts";
import { donut, gradient, snowman, tiny } from "./support/images.ts";
import { evidence, failed, runLeaf, runOrchestrated, succeeded, themeInput } from "./support/jobs.ts";
import { textsResult, validPlan } from "./support/plans.ts";

/** 扩写一轮即合格（主题为 `themeInput()` 的雪人）。 */
const expanded = (size: string): Record<string, ChildOutcome> => ({
  expand_1: {
    state: "SUCCEEDED",
    job_id: "x",
    result: textsResult(
      validPlan(planInput({ title: "雪人", subject_en: "a snowman", kind: "object" }, artSizeByKey(size))),
    ),
  },
});

const bytesOf = (text: string) => new TextEncoder().encode(text);
const reportOf = (bytes: Uint8Array | undefined) =>
  JSON.parse(new TextDecoder().decode(bytes ?? new Uint8Array())) as ReportDocument;
type Block = ReportDocument["blocks"][number];
type Section = Extract<Block, { kind: "SECTION" }>;
const sections = (report: ReportDocument) => report.blocks.filter((b): b is Section => b.kind === "SECTION");
/** 报告里标题以 `prefix` 开头的节（链路的步如「⑤ 切格」）。 */
const sectionOf = (report: ReportDocument, prefix: string): Section => {
  const found = sections(report).find((s) => s.title.startsWith(prefix));
  if (found === undefined) throw new Error(`no section ${prefix}`);
  return found;
};
/** 结论与链路的八步（B2-0005 §4.1）。 */
const STEPS = [
  "结论",
  "① 构思",
  "② 扩写",
  "③ 拼提示词",
  "④ 生图与取景",
  "⑤ 切格",
  "⑥ 合并与点缀",
  "⑦ 挑选",
  "⑧ 评审 · 可读性",
];
const fixture = (name: string) =>
  new Uint8Array(readFileSync(new URL(`../fixtures/artworks/${name}`, import.meta.url)));
const strawberry = () => fixture("subject-strawberry-17x18.png");
const FEATURE_NAMES = [
  "layers",
  "occluded_colors",
  "occluded_cars",
  "max_occlusion",
  "dependency_cycles",
  "ceiling_dock",
] as const;
/** 网格自己的特征属性（按预设默认 Smax，S4）：让断言只盯着要测的那几项。 */
const featuresOf = (grid: { width: number; height: number; rows: string[] }, size: string) => {
  const all = artworkAttributes({ title: "x", size: artSizeByKey(size), source_kind: "generated" }, grid, 1);
  return Object.fromEntries([...FEATURE_NAMES, "edge_density", "mean_region"].map((name) => [name, all[name]]));
};

const APPLE = {
  title: "红苹果",
  story_zh: "一个红苹果",
  subject_en: "a red apple",
  kind: "object",
} as const;
const APPLE_JSON = '{"title":"红苹果","story_zh":"一个红苹果","subject_en":"a red apple","kind":"object"}';

describe("theme", () => {
  test("theme_record writes the theme: attributes and JSON content agree, no generation fields", async () => {
    const output = await runLeaf(themeRecord, APPLE);
    const [item] = output.items;
    expect(item?.attributes).toEqual(APPLE);
    expect(item?.content).toEqual({ bytes: bytesOf(APPLE_JSON), media_type: "application/json" });
    expect(attributeIssuesOf(theme, item?.attributes ?? {})).toEqual([]);
    expect(theme.validate_content?.(item?.content.bytes ?? new Uint8Array(), item?.attributes ?? {})).toEqual([]);
  });

  test("theme_record takes the card fields as optional; refuses a non-ASCII English subject, character or pairing", () => {
    const card = { ...APPLE, character_pool: "animal", character: "fox", pairing: "apple" };
    expect(ThemeRecordParams.parse(card)).toEqual(card);
    expect(ThemeRecordParams.safeParse({ ...APPLE, subject_en: "一个苹果" }).success).toBe(false);
    expect(ThemeRecordParams.safeParse({ ...APPLE, character: "狐狸" }).success).toBe(false);
    expect(ThemeRecordParams.safeParse({ ...APPLE, pairing: "" }).success).toBe(false);
    expect(ThemeRecordParams.safeParse({ ...APPLE, character_pool: "Big Cats" }).success).toBe(false);
  });

  test("theme content is read strictly: bad JSON, unknown or missing fields and disagreement are all refused", () => {
    expect(validateThemeContent(bytesOf("{"), APPLE)).toEqual(["内容不是 UTF-8 编码的有效 JSON"]);
    expect(validateThemeContent(Uint8Array.of(0xff, 0xfe), APPLE)).toEqual(["内容不是 UTF-8 编码的有效 JSON"]);
    expect(validateThemeContent(bytesOf(`${APPLE_JSON.slice(0, -1)},"x":1}`), APPLE)).toEqual([
      expect.stringContaining("x"),
    ]);
    expect(validateThemeContent(bytesOf('{"title":"红苹果"}'), APPLE)).toEqual(
      expect.arrayContaining([expect.stringMatching(/^subject_en：/)]),
    );
    expect(validateThemeContent(bytesOf(APPLE_JSON.replace("红苹果", "青苹果")), APPLE)).toEqual([
      "title 与属性不一致",
    ]);
    expect(validateThemeContent(bytesOf(`${APPLE_JSON.slice(0, -1)},"character":"fox"}`), APPLE)).toEqual([
      "character 与属性不一致",
    ]);
  });

  test("the presets are complete theme_record parameters, distinct, and cover every character pool and both kinds", () => {
    expect(beadBus2Game.presets).toBe(THEME_PRESETS);
    expect(new Set(THEME_PRESETS.map((p) => p.key)).size).toBe(THEME_PRESETS.length);
    expect(new Set(THEME_PRESETS.map((p) => p.params.title)).size).toBe(THEME_PRESETS.length);
    for (const preset of THEME_PRESETS) {
      expect(preset.job_type).toBe("bead_bus2.theme_record");
      expect(preset.fill).toBeUndefined();
      expect(ThemeRecordParams.safeParse(preset.params).success, preset.key).toBe(true);
    }
    expect(new Set(THEME_PRESETS.map((p) => p.params.character_pool))).toEqual(
      new Set(VOCAB.characterPools.map((p) => p.id)),
    );
    expect(new Set(THEME_PRESETS.map((p) => p.params.kind))).toEqual(new Set(["object", "scene"]));
  });
});

describe("art_generate: buy candidates (default 1, R46), pick 1", () => {
  const run = (
    outcomes: Record<string, ReturnType<typeof succeeded>>,
    evidences: ReturnType<typeof evidence>[],
    size = "s17x18",
    candidates = 2,
  ) =>
    runOrchestrated(
      artGenerate,
      { size, candidates, prompt_strategy: "llm_layered_contrast", readability: false },
      { inputs: { theme: [themeInput()] }, evidence: evidences, children: { ...expanded(size), ...outcomes } },
    );

  test("two optional image children, one assess step; of the admitted, the one with more colors is kept", async () => {
    const { output, submitted, steps } = await run({ candidate_1: succeeded("1"), candidate_2: succeeded("2") }, [
      evidence("ev-1", strawberry()),
      evidence("ev-2", snowman()),
    ]);
    expect(submitted.map((c) => [c.callKey, c.type, c.required])).toEqual([
      ["expand_1", "texts.generate", false],
      ["candidate_1", "images.generate", false],
      ["candidate_2", "images.generate", false],
    ]);
    expect(submitted[1]?.params).toEqual({
      prompt: expect.stringMatching(/^Pixel-art style flat icon[\s\S]*Use exactly 4 distinct colors/),
      size: "1024x1024",
      quality: "low",
    });
    expect(steps).toEqual(["plan_input", "prompt_1", "assess"]);
    expect(output.items).toHaveLength(1);
    const [item] = output.items;
    // The strawberry has 3 colors, the snowman 4: the snowman (candidate 2) is kept.
    // 名称是主题名、尺寸是属性（B2-0005 §6）；模型是扩写与选中候选的子 Job 实际用的。
    expect(item?.attributes).toMatchObject({
      source_kind: "generated",
      title: "雪人",
      size: "s17x18",
      colors: 4,
      prompt_strategy: "llm_layered_contrast",
      prompt_version: EXPAND_VERSION,
      text_model: "fake-schema",
      image_model: "fake-flat",
    });
    expect(Object.keys(item?.attributes ?? {}).sort()).toEqual(
      [
        "source_kind",
        "title",
        "size",
        "beads",
        "colors",
        "accent_colors",
        "min_color_beads",
        ...FEATURE_NAMES,
        "edge_density",
        "mean_region",
        "fidelity",
        "prompt_strategy",
        "prompt_version",
        "vocab_version",
        "text_model",
        "image_model",
      ].sort(),
    );
    expect(item?.attributes.fidelity).toBeGreaterThan(0.9);
    // 保真分存到 0.1%。
    expect(Math.round((item?.attributes.fidelity as number) * 1000)).toBe((item?.attributes.fidelity as number) * 1000);
    expect(item?.attributes.ceiling_dock).toBeGreaterThanOrEqual(1);
    expect(attributeIssuesOf(artwork, item?.attributes ?? {})).toEqual([]);
    expect(item?.content.media_type).toBe("image/png");
    expect(artwork.validate_content?.(item?.content.bytes ?? new Uint8Array(), item?.attributes ?? {})).toEqual([]);
    expect(item?.report?.media_type).toBe(REPORT_MEDIA_TYPE);
    const report = reportOf(item?.report?.bytes);
    // 结论常显：准入的验收表与画面、来源一行；链路七步收起，标题后一句结果（ADR-0023 §2）。
    expect(sections(report).map((s) => s.title)).toEqual(STEPS);
    const [conclusion, ...chain] = sections(report);
    expect(conclusion?.collapsed).toBeUndefined();
    expect(conclusion?.blocks[0]).toMatchObject({
      kind: "TABLE",
      title: "尺寸「17×18」（单主体留空） · 准入通过 · 选用候选 2",
      rows: expect.arrayContaining([expect.objectContaining({ metric: "颜色数", verdict: "通过" })]),
    });
    expect(conclusion?.blocks[1]).toMatchObject({
      kind: "LIST",
      entries: [`提示词：一步扩写 · 第 ${EXPAND_VERSION} 版；扩写模型：fake-schema；生图模型：fake-flat`],
    });
    for (const s of chain) expect(s).toMatchObject({ collapsed: true, summary: expect.any(String) });
    expect(sectionOf(report, "① 构思").summary).toBe("一步扩写不构思");
    expect(sectionOf(report, "⑦ 挑选").summary).toMatch(/^2 \/ 2 张准入，选用候选 2（4 色，保真分 [\d.]+%）$/);
    // 挑选只给图：候选按颜色数标在类别上，选用的高亮。
    expect(sectionOf(report, "⑦ 挑选").blocks).toMatchObject([
      {
        kind: "CHART",
        x: { categories: ["候选 1（3 色）", "候选 2（4 色）"] },
        series: [
          { name: "选用", emphasis: "HIGHLIGHT", points: [{ x: "候选 2（4 色）" }] },
          { name: "准入，未选", points: [{ x: "候选 1（3 色）" }] },
        ],
      },
    ]);
    // 报告里不出现策略的英文键。
    expect(JSON.stringify(report)).not.toContain("llm_layered_contrast");
  });

  test("a scene preset uses the scene prompt and its canvas; accent colors and merges are reported", async () => {
    const { output, submitted } = await run(
      { candidate_1: succeeded("1"), candidate_2: failed("IMAGE_PROVIDER_REJECTED") },
      [evidence("ev-1", fixture("scene-island-38x52.png"))],
      "s38x52",
    );
    expect(submitted[1]?.params).toEqual({
      prompt: expect.stringMatching(
        /^Pixel-art style flat picture of one cute character for a 38x52 bead grid[\s\S]*exactly 20 distinct/,
      ),
      size: "1024x1536",
      quality: "low",
    });
    const [item] = output.items;
    expect(item?.attributes).toMatchObject({ size: "s38x52", title: "雪人", beads: 38 * 52, colors: 16 });
    expect(item?.attributes.accent_colors).toBeGreaterThan(0);
    expect(artwork.validate_content?.(item?.content.bytes ?? new Uint8Array(), item?.attributes ?? {})).toEqual([]);
    const report = reportOf(item?.report?.bytes);
    // 切格：一行结果，九种切法画成一张图，选用的高亮；不再附表。
    expect(sectionOf(report, "⑤ 切格").summary).toMatch(
      /^选用切法「.+」，像素一致率 [\d.]+%（9 种切法 [\d.]+%–[\d.]+%），量化后 \d+ 色$/,
    );
    const cut = sectionOf(report, "⑤ 切格").blocks;
    expect(cut).toHaveLength(1);
    expect(cut[0]).toMatchObject({ kind: "CHART", x: { categories: expect.any(Array) } });
    const cutSeries = (cut[0] as Extract<(typeof cut)[number], { kind: "CHART" }>).series;
    expect(cutSeries.map((x) => [x.name, x.points.length])).toEqual([
      ["其他切法", 8],
      ["选用", 1],
    ]);
    // 合并与点缀：颜色构成图，点缀色（少于 Smax）单列一个序列，Smax 画成标注线。
    const merge = sectionOf(report, "⑥ 合并与点缀");
    expect(merge.summary).toMatch(/点缀色 \d+ 种；保真分 [\d.]+%$/);
    const composition = merge.blocks[0] as Extract<(typeof merge.blocks)[number], { kind: "CHART" }>;
    expect(composition).toMatchObject({ kind: "CHART", title: "颜色构成", rules: [{ axis: "Y" }] });
    const beads = composition.series.flatMap((x) => x.points.map((pt) => pt.y as number));
    expect(beads.reduce((a, b) => a + b, 0)).toBe(38 * 52);
    expect(composition.series.find((x) => x.name === "点缀色")?.points).toHaveLength(
      item?.attributes.accent_colors as number,
    );
    expect(sectionOf(report, "④ 生图与取景").summary).toBe("1 张，fake-flat；取景：中心最大裁切框");
  });

  test("an optional child failing does not stop the Job: the other candidate is used", async () => {
    const { output } = await run({ candidate_1: failed("IMAGE_PROVIDER_REJECTED"), candidate_2: succeeded("2") }, [
      evidence("ev-2", snowman()),
    ]);
    expect(output.items[0]?.attributes).toMatchObject({ colors: 4, size: "s17x18" });
    const report = reportOf(output.items[0]?.report?.bytes);
    expect(sectionOf(report, "⑦ 挑选").summary).toBe("只有 1 张候选，不挑");
  });

  test("candidates = 1 buys one image and does not pick: admitted is kept, not admitted fails (R36)", async () => {
    const one = await run({ candidate_1: succeeded("1") }, [evidence("ev-1", strawberry())], "s17x18", 1);
    expect(one.submitted.map((c) => c.callKey)).toEqual(["expand_1", "candidate_1"]);
    expect(one.output.items[0]?.attributes).toMatchObject({ size: "s17x18", colors: 3 });
    const report = reportOf(one.output.items[0]?.report?.bytes);
    expect(sectionOf(report, "⑦ 挑选")).toMatchObject({ summary: "只有 1 张候选，不挑", blocks: [] });
    await expect(
      run({ candidate_1: succeeded("1") }, [evidence("ev-1", gradient())], "s17x18", 1),
    ).rejects.toMatchObject({
      code: "BEAD_BUS2_ARTWORK_NOT_ADMITTED",
      detail: expect.stringMatching(/^候选 1（ev-1）：背景不是纯色：/),
    });
  });

  test("candidates = 3 buys three images, each an optional child; the best admitted is kept", async () => {
    const three = await run(
      { candidate_1: succeeded("1"), candidate_2: succeeded("2"), candidate_3: succeeded("3") },
      [evidence("ev-1", strawberry()), evidence("ev-2", gradient()), evidence("ev-3", snowman())],
      "s17x18",
      3,
    );
    expect(three.submitted.map((c) => [c.callKey, c.required])).toEqual([
      ["expand_1", false],
      ["candidate_1", false],
      ["candidate_2", false],
      ["candidate_3", false],
    ]);
    expect(three.output.items[0]?.attributes).toMatchObject({ colors: 4 });
  });

  test("the chosen setting goes into the prompt and onto the artwork; without one neither carries it", async () => {
    const withSetting = await runOrchestrated(
      artGenerate,
      {
        size: "s17x18",
        candidates: 1,
        prompt_strategy: "llm_layered_contrast",
        readability: false,
        time_of_day: "dusk",
        season: "snow",
        mood: "calm",
      },
      {
        inputs: { theme: [themeInput()] },
        evidence: [evidence("ev-1", snowman())],
        children: { ...expanded("s17x18"), candidate_1: succeeded("1") },
      },
    );
    const promptOf = (run: { submitted: readonly { params: unknown }[] }) =>
      (run.submitted.at(-1)?.params as { prompt?: string } | undefined)?.prompt ?? "";
    expect(promptOf(withSetting)).toContain("Setting: at dusk, in falling snow, calm mood.");
    expect(withSetting.output.items[0]?.attributes).toMatchObject({
      time_of_day: "dusk",
      season: "snow",
      mood: "calm",
    });
    const plain = await run({ candidate_1: succeeded("1") }, [evidence("ev-1", snowman())], "s17x18", 1);
    expect(promptOf(plain)).not.toContain("Setting:");
    expect(plain.output.items[0]?.attributes).not.toHaveProperty("time_of_day");
  });

  test("no image bought: BEAD_BUS2_NO_CANDIDATE (retryable), or IMAGE_PURCHASE_HALTED when spending is unknown", async () => {
    await expect(
      run({ candidate_1: failed("IMAGE_PROVIDER_REJECTED"), candidate_2: failed("IMAGE_PROVIDER_REJECTED") }, []),
    ).rejects.toMatchObject({
      code: "BEAD_BUS2_NO_CANDIDATE",
      detail: `candidate_1 IMAGE_PROVIDER_REJECTED；candidate_2 IMAGE_PROVIDER_REJECTED\n提示词：一步扩写 · 第 ${EXPAND_VERSION} 版，扩写 1 轮`,
    });
    await expect(
      run({ candidate_1: failed("IMAGE_PROVIDER_REJECTED"), candidate_2: failed("COST_UNKNOWN") }, []),
    ).rejects.toMatchObject({
      code: "IMAGE_PURCHASE_HALTED",
      detail: expect.stringContaining("candidate_2 COST_UNKNOWN"),
    });
  });

  test("no candidate admitted: BEAD_BUS2_ARTWORK_NOT_ADMITTED, the detail naming what each one lacks", async () => {
    await expect(
      run({ candidate_1: succeeded("1"), candidate_2: succeeded("2") }, [
        evidence("ev-1", gradient()),
        evidence("ev-2", tiny()),
      ]),
    ).rejects.toMatchObject({
      code: "BEAD_BUS2_ARTWORK_NOT_ADMITTED",
      detail: expect.stringMatching(/^候选 1（ev-1）：背景不是纯色：[^\n]*\n候选 2（ev-2）：主体太小：/),
    });
    // A scene preset with a cut-out subject and with too few colors.
    await expect(
      run(
        { candidate_1: succeeded("1"), candidate_2: succeeded("2") },
        [evidence("ev-1", snowman()), evidence("ev-2", fixture("scene-snowman-24x28.png"))],
        "s38x52",
      ),
    ).rejects.toMatchObject({
      code: "BEAD_BUS2_ARTWORK_NOT_ADMITTED",
      detail: expect.stringMatching(
        /^候选 1（ev-1）：画成了单主体留白图：[^\n]*\n候选 2（ev-2）：颜色不足：6 色，38×52 至少 16 色；/,
      ),
    });
  });

  test("a child that succeeded without an evidence id or model is a platform breach, not a quiet skip", async () => {
    await expect(
      runOrchestrated(
        artGenerate,
        { size: "s17x18", candidates: 2, prompt_strategy: "llm_layered_contrast", readability: false },
        {
          inputs: { theme: [themeInput()] },
          children: {
            ...expanded("s17x18"),
            candidate_1: { state: "SUCCEEDED", job_id: "j", result: { evidence_id: "ev-1" } },
            candidate_2: failed("X"),
          },
        },
      ),
    ).rejects.toThrow(/"model"/);
  });

  test("deterministic: the same evidence gives the same artwork and report bytes", async () => {
    const once = () =>
      run({ candidate_1: succeeded("1"), candidate_2: succeeded("2") }, [
        evidence("ev-1", snowman()),
        evidence("ev-2", donut()),
      ]);
    const [a, b] = [await once(), await once()];
    expect(a.output.items[0]?.content.bytes).toEqual(b.output.items[0]?.content.bytes);
    expect(a.output.items[0]?.report?.bytes).toEqual(b.output.items[0]?.report?.bytes);
  });
});

describe("art_select: pick again from bought evidence", () => {
  test("free, no children: the same evidence gives the same artwork as art_generate", async () => {
    const evidences = [evidence("ev-1", snowman()), evidence("ev-2", donut())];
    const selected = await runLeaf(
      artSelect,
      { evidence: ["ev-1", "ev-2"], size: "s17x18" },
      { inputs: { theme: [themeInput()] }, evidence: evidences },
    );
    const generated = await runOrchestrated(
      artGenerate,
      { size: "s17x18", candidates: 2, prompt_strategy: "llm_layered_contrast", readability: false },
      {
        inputs: { theme: [themeInput()] },
        evidence: evidences,
        children: { ...expanded("s17x18"), candidate_1: succeeded("1"), candidate_2: succeeded("2") },
      },
    );
    expect(selected.items[0]?.content.bytes).toEqual(generated.output.items[0]?.content.bytes);
    // The same measured artwork; reselecting does not know the prompt nor the models (B2-0005 §3.8: strategy none).
    const {
      prompt_strategy: _s,
      prompt_version: _v,
      text_model: _t,
      image_model: _i,
      vocab_version: _w,
      ...measured
    } = generated.output.items[0]?.attributes ?? {};
    expect(selected.items[0]?.attributes).toEqual({ ...measured, prompt_strategy: "none" });
    const report = reportOf(selected.items[0]?.report?.bytes);
    // 没发生的步写明原因、不省略节。
    expect(sections(report).map((s) => s.title)).toEqual(STEPS);
    expect(sectionOf(report, "② 扩写").summary).toBe("凭证据重选，没有扩写");
    expect(artSelect.paid).toBeUndefined();
  });

  test("another preset re-runs the pipeline for it; evidence that is gone ends with EVIDENCE_EXPIRED", async () => {
    // 16 colors: inside the 38×52 range 16–20 (R43).
    const one = await runLeaf(
      artSelect,
      { evidence: ["ev-1"], size: "s38x52" },
      { inputs: { theme: [themeInput()] }, evidence: [evidence("ev-1", fixture("scene-island-38x52.png"))] },
    );
    expect(one.items[0]?.attributes).toMatchObject({ size: "s38x52", beads: 1976, colors: 16 });
    await expect(
      runLeaf(artSelect, { evidence: ["ev-9"], size: "s24x28" }, { inputs: { theme: [themeInput()] } }),
    ).rejects.toMatchObject({ code: "EVIDENCE_EXPIRED" });
  });
});

describe("artwork content", () => {
  test("palette PNG round trip: transparent cells are empty", () => {
    const grid = { width: 4, height: 3, rows: ["aaaa", "jjjj", "u..u"] };
    expect(readArtworkPng(artworkPng(grid))).toEqual({ grid });
  });

  test("semi-transparent and non-palette pixels are refused, with a few located examples", () => {
    const data = new Uint8Array(2 * 1 * 4);
    data.set([224, 51, 46, 128], 0);
    data.set([1, 2, 3, 255], 4);
    expect(validateArtworkContent(encodePng({ width: 2, height: 1, data }), {})).toEqual([
      "2 个像素既不是不透明的调色板颜色，也不是全透明，如 (0,0) rgba(224,51,46,128)、(1,0) rgba(1,2,3,255)",
    ]);
    expect(validateArtworkContent(Uint8Array.of(1), {})).toEqual([expect.stringMatching(/^PNG 无法读取/)]);
  });

  test("the size must be a preset and match the picture; a scene has no empty cell; attributes agree", () => {
    const scene = {
      width: 24,
      height: 28,
      rows: Array.from({ length: 28 }, (_, y) => (y < 14 ? "u" : "q").repeat(24)),
    };
    const attrs = {
      source_kind: "generated",
      title: "x",
      size: "s24x28",
      beads: 672,
      colors: 2,
      accent_colors: 0,
      min_color_beads: 336,
      fidelity: 0.97,
      ...featuresOf(scene, "s24x28"),
    };
    expect(validateArtworkContent(artworkPng(scene), attrs)).toEqual([]);
    // The features are measured on the picture (default Smax of the preset, S4) and must agree too.
    const ceiling = Number(featuresOf(scene, "s24x28").ceiling_dock);
    const wrong = ceiling === 1 ? 2 : 1;
    expect(validateArtworkContent(artworkPng(scene), { ...attrs, ceiling_dock: wrong })).toEqual([
      `属性 ceiling_dock 为 ${wrong}，画作实际为 ${ceiling}`,
    ]);
    expect(validateArtworkContent(artworkPng(scene), { ...attrs, size: "s20x20" })).toEqual([
      "属性 size 为 s20x20，不是预设尺寸",
    ]);
    expect(validateArtworkContent(artworkPng(scene), { ...attrs, size: "s17x18" })).toEqual([
      "原件 24×28，预设 s17x18 是 17×18",
    ]);
    const holed = { ...scene, rows: [`.${"u".repeat(23)}`, ...scene.rows.slice(1)] };
    expect(validateArtworkContent(artworkPng(holed), { ...attrs, ...featuresOf(holed, "s24x28") })).toEqual([
      "铺满构图不允许空格（透明像素），原件有 1 格",
      "属性 beads 为 672，画作实际为 671",
      "属性 min_color_beads 为 336，画作实际为 335",
    ]);
    // A color with fewer beads than Smax 24 is an accent; the counts must agree with the picture.
    const accent = { ...scene, rows: [`j${"u".repeat(23)}`, ...scene.rows.slice(1)] };
    expect(
      validateArtworkContent(artworkPng(accent), {
        ...attrs,
        colors: 3,
        min_color_beads: 1,
        ...featuresOf(accent, "s24x28"),
      }),
    ).toEqual(["属性 accent_colors 为 0，画作实际为 1"]);
    // A single subject may leave cells empty; there is no re-admission against a target (R28).
    const subject = {
      width: 17,
      height: 18,
      rows: Array.from({ length: 18 }, (_, y) => (y < 9 ? "." : "j").repeat(17)),
    };
    expect(
      validateArtworkContent(artworkPng(subject), {
        ...attrs,
        size: "s17x18",
        width: 17,
        height: 18,
        beads: 153,
        colors: 1,
        accent_colors: 0,
        min_color_beads: 153,
        ...featuresOf(subject, "s17x18"),
      }),
    ).toEqual([]);
  });
});

describe("texture (RS-15)", () => {
  test("edge density counts differing neighbour pairs; mean region is beads per same-colour 4-connected region", () => {
    // 全同色：没有边界，一整块。
    expect(textureOf({ width: 3, height: 2, rows: ["aaa", "aaa"] })).toEqual({ edgeDensity: 0, meanRegion: 6 });
    // 棋盘：每对相邻都异色，每颗珠子自成一块。
    expect(textureOf({ width: 3, height: 2, rows: ["aba", "bab"] })).toEqual({ edgeDensity: 1, meanRegion: 1 });
    // 两条色带：7 对里 3 对异色（竖向），两块各 3 珠。
    expect(textureOf({ width: 3, height: 2, rows: ["aaa", "bbb"] })).toEqual({ edgeDensity: 0.429, meanRegion: 3 });
    // 空格不算珠子也不算珠对；对角相接不连通。
    expect(textureOf({ width: 2, height: 2, rows: ["a.", ".a"] })).toEqual({ edgeDensity: 0, meanRegion: 1 });
  });
});
