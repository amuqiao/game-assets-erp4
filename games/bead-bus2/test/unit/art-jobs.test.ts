// 画作的 Job（B2-0005 §3、§6，R36、R59，手写画面；抽签与写画面在 art-picture.test.ts）：买 candidates 张挑 1（默认 1，R46；每张一个可选生图
// 子 Job、按预设尺寸的提示词与画布、步骤 assess、按「颜色数 → 保真分 → 序号」挑选、报告；1 张时不挑、准入不过即失败）、
// 买不到与花费不明、都不准入时逐张写明、凭证据重选、原件校验（规范 PNG、尺寸、透明规则、属性与特征一致）与确定性。

import { readFileSync } from "node:fs";
import { REPORT_MEDIA_TYPE, type ReportDocument, ReportDocumentSchema, reportEvidenceIds } from "@erp4/sdk";
import { encodePng } from "@erp4/sdk/png";
import { attributeIssuesOf } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { artGenerate, artSelect, artwork } from "../../module.ts";
import {
  ArtSelectParams,
  artSizeByKey,
  artworkAttributes,
  artworkPng,
  DEFAULT_PROMPT_CRAFTS,
  PROCESS_CRAFTS,
  PROMPT_CRAFTS,
  PROMPT_VERSION,
  readArtworkPng,
  textureOf,
  validateArtworkContent,
} from "../../src/server/index.ts";
import { PALETTE } from "../../src/shared/palette.ts";
import { donut, gradient, type Rgb, sectors, snowman, tiny } from "./support/images.ts";
import { evidence, failed, runLeaf, runOrchestrated, succeeded } from "./support/jobs.ts";

/** 手写的画面：不抽签、不调文本模型。 */
const SNOWMAN = { title: "雪人", subject_en: "a snowman" } as const;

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
/** 结论与链路的十步（B2-0005 §4.4）。 */
const STEPS = [
  "结论",
  "① 抽签",
  "② 写画面",
  "③ 拼提示词",
  "④ 生图与取景",
  "⑤ 切格",
  "⑥ 合并与点缀",
  "⑦ 加工",
  "⑧ 画面指标",
  "⑨ 挑选",
  "⑩ 评审 · 可读性",
];
/** 只跑「无固定步骤」：这些用例测 Job 的接线与报告，加工另测。 */
/** 留空默认列表的第一种画法（不写死策略名：默认顺序按批次评估调整）。 */
const SUBJECT_FIRST = PROMPT_CRAFTS.get(DEFAULT_PROMPT_CRAFTS.SUBJECT[0]);
const BASE_ONLY = { crafts: ["base"], loop_steps: 0 };
/** 画面规格的属性（B2-0006 §8.5）。 */
const PICTURE_NAMES = [
  "picture_model",
  "picture_model_version",
  "picture_hit",
  "picture_loss",
  "choice",
  "choice_1",
  "choice_2",
  "choice_3",
  "choice_4",
  "choice_5",
  "big_share",
  "narrow",
  "occluded_share",
  "top_region",
  "row_colors",
  "noise",
  "locked",
  "leak",
  // 结构读数（B2-0016 §3）：只记录，同样由原件测得。
  "region_cv",
  "max_gate_share",
  "lock_depth",
  "color_entropy",
  "outline_coverage",
  "colorfulness",
  // 与竞品参考分布的距离（B2-0006 §9.1）：只记录。
  "pattern_kl",
  "area_w1",
] as const;
/** 画面读数（原件测得，`validate_content` 核对）。 */
const READING_NAMES = PICTURE_NAMES.slice(4);
const fixture = (name: string) =>
  new Uint8Array(readFileSync(new URL(`../fixtures/artworks/${name}`, import.meta.url)));
const strawberry = () => fixture("subject-strawberry-17x18.png");
const rgbOf = (key: string) => PALETTE.find((c) => c.key === key)?.rgb as unknown as Rgb;
/** 白底上的四色扇形：铺满尺寸的前景（R63）。 */
/** 品红底上六色扇形：铺满时品红也是一色，共 7 色，够 38×52 的下限 6 色。 */
const sixSectors = () => sectors(["j", "u", "o", "q", "w", "l"].map(rgbOf));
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
  return Object.fromEntries(
    [...FEATURE_NAMES, "edge_density", "mean_region", ...READING_NAMES].map((name) => [name, all[name]]),
  );
};

describe("art_generate: buy candidates (default 1, R46), pick 1", () => {
  const run = (
    outcomes: Record<string, ReturnType<typeof succeeded>>,
    evidences: ReturnType<typeof evidence>[],
    size = "s17x18",
    candidates = 2,
  ) =>
    runOrchestrated(
      artGenerate,
      {
        size,
        candidates,
        colors: artSizeByKey(size).colors.max,
        ...SNOWMAN,
        readability: false,
        process: BASE_ONLY,
      },
      { evidence: evidences, children: { ...outcomes } },
    );

  test("two optional image children, one assess step; of the admitted, the smaller picture loss is kept (R62)", async () => {
    const { output, submitted, steps } = await run({ candidate_1: succeeded("1"), candidate_2: succeeded("2") }, [
      evidence("ev-1", strawberry()),
      evidence("ev-2", snowman()),
    ]);
    expect(submitted.map((c) => [c.callKey, c.type, c.required])).toEqual([
      ["candidate_1", "images.generate", false],
      ["candidate_2", "images.generate", false],
    ]);
    expect(submitted[0]?.params).toEqual({
      prompt: expect.stringMatching(
        /^A cute cartoon illustration of one subject alone[\s\S]*Use exactly 6 distinct colors[\s\S]*filling most of the picture: a snowman/,
      ),
      size: "1024x1024",
      quality: "low",
      background: "transparent",
    });
    expect(steps).toEqual(["prompt", "assess"]);
    expect(output.items).toHaveLength(1);
    const [item] = output.items;
    // 按画面规格挑（R62 阶段 2）：草莓（原图 1，3 色）的画面损失更小，选用草莓。
    // 名称是手写的、尺寸是属性（B2-0005 §6）；手写不调文本模型，没有小故事与来源；生图模型是选中候选的子 Job 实际用的。
    expect(item?.attributes).toMatchObject({
      source_kind: "generated",
      size: "s17x18",
      colors: 3,
      ...SNOWMAN,
      prompt_version: PROMPT_VERSION,
      image_model: "fake-flat",
      process_craft: "base",
      process_changed: 0,
    });
    expect(Object.keys(item?.attributes ?? {}).sort()).toEqual(
      [
        "source_kind",
        "title",
        "size",
        "transparent",
        "beads",
        "colors",
        "accent_colors",
        "min_color_beads",
        ...FEATURE_NAMES,
        "edge_density",
        "mean_region",
        ...PICTURE_NAMES,
        "fidelity",
        "subject_en",
        "prompt_version",
        "prompt_craft",
        "prompt_craft_version",
        "vocab_version",
        "image_model",
        "process_craft",
        "process_craft_version",
        "process_steps",
        "process_changed",
      ].sort(),
    );
    expect(item?.attributes.fidelity).toBeGreaterThan(0.85);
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
      title: "尺寸「17×18」（单主体留空） · 准入通过 · 选用原图 1 · 无固定步骤",
      rows: expect.arrayContaining([expect.objectContaining({ metric: "颜色数", verdict: "通过" })]),
    });
    expect(conclusion?.blocks[1]).toMatchObject({
      kind: "LIST",
      entries: [
        `提示词：第 ${PROMPT_VERSION} 版；画风工艺：${SUBJECT_FIRST.title}（prompt_craft/${SUBJECT_FIRST.key}@${SUBJECT_FIRST.version}）；写画面模型：—；生图模型：fake-flat`,
      ],
    });
    for (const s of chain) expect(s).toMatchObject({ collapsed: true, summary: expect.any(String) });
    expect(sectionOf(report, "① 抽签").summary).toBe("手写画面，不抽签");
    expect(sectionOf(report, "② 写画面").summary).toBe("手写，没有调用文本模型");
    // ⑧ 画面指标（B2-0006 §8，阶段 2）：按损失参与挑选；属性与报告同一判定；图把六项画在各自区间的相对位置上。
    const picture = sectionOf(report, "⑧ 画面指标");
    expect(picture.summary).toMatch(
      new RegExp(`^选中候选${item?.attributes.picture_hit ? "命中" : "未命中"}画面规格「标准」：\\d+ / \\d+ 项在内`),
    );
    expect(picture.summary).toContain(`损失 ${item?.attributes.picture_loss}；不拦截，按损失参与挑选`);
    expect(picture.blocks[0]).toMatchObject({
      kind: "CHART",
      bands: [{ axis: "X", from: 0, to: 1, name: "画面区间「轻」" }],
    });
    expect(sectionOf(report, "⑨ 挑选").summary).toMatch(
      /^2 \/ 2 个候选准入，选用原图 1 · 无固定步骤（3 色，画面损失 [\d.]+，保真分 [\d.]+%）$/,
    );
    // 挑选只给图：候选按颜色数标在类别上，选用的高亮。
    expect(sectionOf(report, "⑨ 挑选").blocks).toMatchObject([
      {
        kind: "CHART",
        x: { categories: ["原图 1 · 无固定步骤（3 色）", "原图 2 · 无固定步骤（4 色）"] },
        series: [
          { name: "选用", emphasis: "HIGHLIGHT", points: [{ x: "原图 1 · 无固定步骤（3 色）" }] },
          { name: "准入，未选", points: [{ x: "原图 2 · 无固定步骤（4 色）" }] },
        ],
      },
    ]);
  });

  test("a filled preset: an opaque whole picture cut edge to edge, its canvas; the report shows each step", async () => {
    const { output, submitted } = await run(
      { candidate_1: succeeded("1"), candidate_2: failed("IMAGE_PROVIDER_REJECTED") },
      [evidence("ev-1", sixSectors())],
      "s38x52",
    );
    expect(submitted[0]?.params).toEqual({
      prompt: expect.stringMatching(
        /^A cute cartoon illustration, the whole canvas filled[\s\S]*exactly 16 distinct colors in total, background included/,
      ),
      size: "1024x1536",
      quality: "low",
      background: "opaque",
    });
    const [item] = output.items;
    expect(item?.attributes).toMatchObject({
      size: "s38x52",
      title: "雪人",
      transparent: false,
      beads: 38 * 52,
    });
    expect(artwork.validate_content?.(item?.content.bytes ?? new Uint8Array(), item?.attributes ?? {})).toEqual([]);
    const report = reportOf(item?.report?.bytes);
    expect(sections(report).map((x) => x.title)).toEqual(STEPS);
    // 切格：一行结果，九种切法画成一张图，选用的高亮；不再附表。
    expect(sectionOf(report, "⑤ 切格").summary).toMatch(
      /^选用切法「.+」，像素一致率 [\d.]+%（9 种切法 [\d.]+%–[\d.]+%），量化后 \d+ 色$/,
    );
    const cut = sectionOf(report, "⑤ 切格").blocks;
    expect(cut).toHaveLength(1);
    const cutSeries = (cut[0] as Extract<(typeof cut)[number], { kind: "CHART" }>).series;
    expect(cutSeries.map((x) => [x.name, x.points.length])).toEqual([
      ["其他切法", 8],
      ["选用", 1],
    ]);
    // 合并与点缀：颜色构成图（整张），点缀色单列一个序列，Smax 画成标注线。
    const merge = sectionOf(report, "⑥ 合并与点缀");
    const composition = merge.blocks[0] as Extract<(typeof merge.blocks)[number], { kind: "CHART" }>;
    expect(composition).toMatchObject({ kind: "CHART", title: "颜色构成", rules: [{ axis: "Y" }] });
    const beads = composition.series.flatMap((x) => x.points.map((pt) => pt.y as number));
    expect(beads.reduce((a, b) => a + b, 0)).toBe(38 * 52);
    expect(sectionOf(report, "④ 生图与取景").summary).toBe("1 张，fake-flat；取景：整图居中裁成预设宽高比");
  });

  test("an optional child failing does not stop the Job: the other candidate is used", async () => {
    const { output } = await run({ candidate_1: failed("IMAGE_PROVIDER_REJECTED"), candidate_2: succeeded("2") }, [
      evidence("ev-2", snowman()),
    ]);
    expect(output.items[0]?.attributes).toMatchObject({ colors: 4, size: "s17x18" });
    const report = reportOf(output.items[0]?.report?.bytes);
    expect(sectionOf(report, "⑨ 挑选").summary).toMatch(/^1 \/ 1 个候选准入，选用原图 2 · 无固定步骤/);
  });

  test("candidates = 1 buys one image: its admitted candidate is kept, none admitted fails (R36)", async () => {
    const one = await run({ candidate_1: succeeded("1") }, [evidence("ev-1", strawberry())], "s17x18", 1);
    expect(one.submitted.map((c) => c.callKey)).toEqual(["candidate_1"]);
    expect(one.output.items[0]?.attributes).toMatchObject({ size: "s17x18", colors: 3 });
    const report = reportOf(one.output.items[0]?.report?.bytes);
    expect(sectionOf(report, "⑨ 挑选").summary).toMatch(/^1 \/ 1 个候选准入，选用原图 1 · 无固定步骤/);
    await expect(
      run({ candidate_1: succeeded("1") }, [evidence("ev-1", gradient())], "s17x18", 1),
    ).rejects.toMatchObject({
      code: "BEAD_BUS2_ARTWORK_NOT_ADMITTED",
      detail: expect.stringMatching(/^原图 1（ev-1）：背景不是纯色：/),
    });
  });

  test("candidates = 3 buys three images, each an optional child; the best admitted is kept", async () => {
    // 留空只登记了两种画法，三张要给第三种不同的画法——没有就受理时拒绝（同一画法买两张只是赌随机性，R65）。
    await expect(run({}, [evidence("ev-1", strawberry())], "s17x18", 3)).rejects.toThrow(/画风工艺/);
    const three = await runOrchestrated(
      artGenerate,
      {
        size: "s38x52",
        candidates: 3,
        colors: 16,
        ...SNOWMAN,
        readability: false,
        process: BASE_ONLY,
      },
      {
        // 第 1、3 张带透明像素，铺满时不准入（R63），只剩第 2 张。
        evidence: [evidence("ev-1", strawberry()), evidence("ev-2", sixSectors()), evidence("ev-3", strawberry())],
        children: { candidate_1: succeeded("1"), candidate_2: succeeded("2"), candidate_3: succeeded("3") },
      },
    );
    expect(three.submitted.map((c) => [c.callKey, c.required])).toEqual([
      ["candidate_1", false],
      ["candidate_2", false],
      ["candidate_3", false],
    ]);
    expect(new Set(three.submitted.map((c) => (c.params as { prompt: string }).prompt)).size).toBe(3);
    // 第 2 张原图（扇形，唯一准入的）用默认列表的第 2 种画法。
    expect(three.output.items[0]?.attributes).toMatchObject({ prompt_craft: DEFAULT_PROMPT_CRAFTS.SCENE[1] });
  });

  test("no image bought: BEAD_BUS2_NO_CANDIDATE (retryable), or IMAGE_PURCHASE_HALTED when spending is unknown", async () => {
    await expect(
      run({ candidate_1: failed("IMAGE_PROVIDER_REJECTED"), candidate_2: failed("IMAGE_PROVIDER_REJECTED") }, []),
    ).rejects.toMatchObject({
      code: "BEAD_BUS2_NO_CANDIDATE",
      detail: `candidate_1 IMAGE_PROVIDER_REJECTED；candidate_2 IMAGE_PROVIDER_REJECTED\n画面：雪人（手写）；提示词第 ${PROMPT_VERSION} 版`,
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
      detail: expect.stringMatching(/^原图 1（ev-1）：背景不是纯色：[^\n]*\n原图 2（ev-2）：主体太小：/),
    });
    // 铺满尺寸：两色扇形加品红底共 3 色，不到 38×52 的下限 6 色。
    await expect(
      run(
        { candidate_1: succeeded("1"), candidate_2: failed("IMAGE_PROVIDER_REJECTED") },
        [evidence("ev-1", sectors(["j", "u"].map(rgbOf)))],
        "s38x52",
      ),
    ).rejects.toMatchObject({
      code: "BEAD_BUS2_ARTWORK_NOT_ADMITTED",
      detail: expect.stringMatching(/^原图 1（ev-1）：颜色不足：3 色/),
    });
  });

  test("a child that succeeded without an evidence id or model is a platform breach, not a quiet skip", async () => {
    await expect(
      runOrchestrated(
        artGenerate,
        { size: "s17x18", candidates: 2, ...SNOWMAN, readability: false },
        {
          children: {
            candidate_1: { state: "SUCCEEDED", job_id: "j", result: { evidence_id: "ev-1" } },
            candidate_2: failed("X"),
          },
        },
      ),
    ).rejects.toThrow(/"model"/);
  });

  test("all crafts by default: every image × craft × variant is a candidate, all picked together (R64)", async () => {
    const { output } = await runOrchestrated(
      artGenerate,
      // 默认工艺与变体数；回环关掉（回环另测，38×52 回环太慢）。
      {
        size: "s38x52",
        candidates: 1,
        colors: 16,
        ...SNOWMAN,
        readability: false,
        seed: 3,
        process: { loop_steps: 0 },
      },
      { evidence: [evidence("ev-1", sixSectors())], children: { candidate_1: succeeded("1") } },
    );
    const item = output.items[0];
    expect(PROCESS_CRAFTS.keys).toContain(item?.attributes.process_craft);
    expect(attributeIssuesOf(artwork, item?.attributes ?? {})).toEqual([]);
    const section = sectionOf(reportOf(item?.report?.bytes), "⑦ 加工");
    // 链路数 = 确定的工艺各 1 条 + 有随机性的工艺各「变体数」条；回环关闭时每条链路交出 1 个（默认值可调，不写死）。
    const match =
      /^1 张原图 × \d+ 个工艺(?:（\d+ 个各 \d+ 个变体）)? → (\d+) 条链路；回环关闭；交出 (\d+) 个候选（去重后 \d+ 个），按「[^」]+」（final_pick\/\w+@\d+）挑；种子 3$/.exec(
        section.summary ?? "",
      );
    expect(match?.[1]).toBe(match?.[2]);
    expect(match).not.toBeNull();
    // 链路记录（B2-0005 §4.5）：每张原图一组图——原图（证据）、切格合并后、每条链路交出的候选，选中的恰一张高亮。
    const images = section.blocks.filter((b): b is Extract<Block, { kind: "IMAGES" }> => b.kind === "IMAGES");
    expect(images).toHaveLength(1);
    const tiles = images[0]?.images ?? [];
    expect(tiles[0]?.source).toEqual({ kind: "EVIDENCE", evidence_id: "ev-1" });
    expect(tiles.slice(1).every((t) => t.source.kind === "INLINE")).toBe(true);
    expect(tiles).toHaveLength(2 + Number(match?.[2]));
    expect(tiles.filter((t) => t.highlight === true)).toHaveLength(1);
    expect(reportEvidenceIds(ReportDocumentSchema.parse(reportOf(item?.report?.bytes)))).toEqual(["ev-1"]);
    const detail = section.blocks.find((b): b is Extract<Block, { kind: "SECTION" }> => b.kind === "SECTION");
    const table = detail?.blocks.find((b): b is Extract<Block, { kind: "TABLE" }> => b.kind === "TABLE");
    expect(table?.rows).toHaveLength(Number(match?.[2]));
    expect(table?.rows.filter((r) => String(r.name).startsWith("★ "))).toHaveLength(1);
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
  test("the loop records each step: kept states as pictures, finalists in a table; each chain hands over at most loop_keep", async () => {
    const keep = 2;
    const selected = await runLeaf(
      artSelect,
      {
        title: "雪人",
        evidence: ["ev-1"],
        size: "s24x28",
        seed: 7,
        process: { crafts: ["base", "lines"], loop_steps: 2, loop_keep: keep },
      },
      { evidence: [evidence("ev-1", sixSectors())] },
    );
    const section = sectionOf(reportOf(selected.items[0]?.report?.bytes), "⑦ 加工");
    expect(section.summary).toMatch(new RegExp(`保留 ${keep} 个`));
    const [chains, handed] = (/→ (\d+) 条链路.*交出 (\d+) 个候选/.exec(section.summary ?? "") ?? [])
      .slice(1)
      .map(Number);
    expect(handed).toBeGreaterThanOrEqual(chains as number);
    expect(handed).toBeLessThanOrEqual((chains as number) * keep);
    const detail = section.blocks.find((b): b is Extract<Block, { kind: "SECTION" }> => b.kind === "SECTION");
    const tables = detail?.blocks.filter((b): b is Extract<Block, { kind: "TABLE" }> => b.kind === "TABLE") ?? [];
    const rounds = tables.find((t) => t.title?.startsWith("回环每步入围"));
    const kept = (rounds?.rows ?? []).filter((r) => r.kept !== "—");
    const pictures = detail?.blocks
      .filter((b): b is Extract<Block, { kind: "IMAGES" }> => b.kind === "IMAGES")
      .flatMap((b) => b.images);
    expect(kept.length).toBeGreaterThan(0);
    // 每个保留的入围者恰有一张图。
    expect(pictures ?? []).toHaveLength(kept.length);
    expect(ReportDocumentSchema.safeParse(reportOf(selected.items[0]?.report?.bytes)).success).toBe(true);
  });

  test("free, no children: the same evidence gives the same artwork as art_generate", async () => {
    const evidences = [evidence("ev-1", snowman()), evidence("ev-2", donut())];
    const selected = await runLeaf(
      artSelect,
      { title: "雪人", evidence: ["ev-1", "ev-2"], size: "s17x18", seed: 7 },
      { evidence: evidences },
    );
    const generated = await runOrchestrated(
      artGenerate,
      { size: "s17x18", candidates: 2, ...SNOWMAN, readability: false, seed: 7 },
      {
        evidence: evidences,
        children: { candidate_1: succeeded("1"), candidate_2: succeeded("2") },
      },
    );
    expect(selected.items[0]?.content.bytes).toEqual(generated.output.items[0]?.content.bytes);
    // The same measured artwork; reselecting does not know the picture, the prompt nor the models (B2-0005 §3.8).
    const {
      subject_en: _s,
      prompt_version: _v,
      image_model: _i,
      vocab_version: _w,
      prompt_craft: _p,
      prompt_craft_version: _pv,
      ...measured
    } = generated.output.items[0]?.attributes ?? {};
    expect(selected.items[0]?.attributes).toEqual(measured);
    const report = reportOf(selected.items[0]?.report?.bytes);
    // 没发生的步写明原因、不省略节。
    expect(sections(report).map((s) => s.title)).toEqual(STEPS);
    expect(sectionOf(report, "② 写画面").summary).toBe("凭证据重选，不知道原画面");
    expect(artSelect.paid).toBeUndefined();
  });

  test("another preset re-runs the pipeline for it; evidence that is gone ends with EVIDENCE_EXPIRED", async () => {
    // 铺满尺寸：同一份证据按整图重跑（R63），两次相同。
    const again = () =>
      runLeaf(
        artSelect,
        { title: "扇形", evidence: ["ev-1"], size: "s38x52", process: BASE_ONLY },
        { evidence: [evidence("ev-1", sixSectors())] },
      );
    const [one, two] = [await again(), await again()];
    expect(one.items[0]?.attributes).toMatchObject({ size: "s38x52", title: "扇形", beads: 1976 });
    expect(one.items[0]?.content.bytes).toEqual(two.items[0]?.content.bytes);
    await expect(runLeaf(artSelect, { title: "海岛", evidence: ["ev-9"], size: "s24x28" })).rejects.toMatchObject({
      code: "EVIDENCE_EXPIRED",
    });
  });
  test("reusing bought images keeps their prompt crafts for attribution; one per evidence", async () => {
    const out = await runLeaf(
      artSelect,
      {
        title: "扇形",
        evidence: ["ev-1"],
        size: "s38x52",
        process: BASE_ONLY,
        prompt_crafts: [DEFAULT_PROMPT_CRAFTS.SCENE[0]],
      },
      { evidence: [evidence("ev-1", sixSectors())] },
    );
    const key = DEFAULT_PROMPT_CRAFTS.SCENE[0];
    expect(out.items[0]?.attributes).toMatchObject({
      prompt_craft: key,
      prompt_craft_version: PROMPT_CRAFTS.get(key).version,
    });
    const params = { title: "扇形", evidence: ["ev-1", "ev-2"], size: "s38x52", prompt_crafts: [key] };
    expect(ArtSelectParams.safeParse(params).success).toBe(false);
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
      transparent: false,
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
    // 透明留空开着时同一尺寸允许空格（R60）；开关必须是布尔。
    expect(
      validateArtworkContent(artworkPng(holed), { ...attrs, ...featuresOf(holed, "s24x28"), transparent: true }),
    ).toEqual(["属性 beads 为 672，画作实际为 671", "属性 min_color_beads 为 336，画作实际为 335"]);
    const { transparent: _, ...untold } = attrs;
    expect(validateArtworkContent(artworkPng(scene), untold)).toEqual(["属性 transparent 为 undefined，应为布尔"]);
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
        transparent: true,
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

describe("texture (layering readings)", () => {
  test("edge density counts differing neighbour pairs; mean region is beads per same-colour 4-connected region", () => {
    // 全同色：没有边界，一整块。
    expect(textureOf({ width: 3, height: 2, rows: ["aaa", "aaa"] })).toEqual({
      flatNoise: 0,
      edgeDensity: 0,
      meanRegion: 6,
    });
    // 棋盘：每对相邻都异色，每颗珠子自成一块。
    expect(textureOf({ width: 3, height: 2, rows: ["aba", "bab"] })).toEqual({
      flatNoise: 0,
      edgeDensity: 1,
      meanRegion: 1,
    });
    // 两条色带：7 对里 3 对异色（竖向），两块各 3 珠。
    expect(textureOf({ width: 3, height: 2, rows: ["aaa", "bbb"] })).toEqual({
      flatNoise: 0,
      edgeDensity: 0.429,
      meanRegion: 3,
    });
    // 空格不算珠子也不算珠对；对角相接不连通。
    expect(textureOf({ width: 2, height: 2, rows: ["a.", ".a"] })).toEqual({
      flatNoise: 0,
      edgeDensity: 0,
      meanRegion: 1,
    });
  });

  test("flat noise is the share of isolated beads whose four neighbours are one colour", () => {
    // 平坦色块里的一个点：唯一的孤立珠，四邻同色。
    expect(textureOf({ width: 3, height: 3, rows: ["aaa", "aba", "aaa"] }).flatNoise).toBe(1);
    // 交界处的点：四邻两种颜色，孤立但不在平坦区。
    expect(textureOf({ width: 3, height: 3, rows: ["aaa", "aba", "ccc"] }).flatNoise).toBe(0);
    // 贴画边的孤立珠：画外算不同，不算平坦区。
    expect(textureOf({ width: 3, height: 2, rows: ["aba", "aaa"] }).flatNoise).toBe(0);
  });
});
