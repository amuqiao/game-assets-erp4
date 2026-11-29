// 主题与画作的 Job（B2-0004、B2-0005 §1、§5）：登记主题与预设、买 2 挑 1（两个可选生图子 Job、步骤 assess、挑选、报告）、
// 买不到与花费不明、都不准入时逐张写明、凭证据重选、原件校验与确定性。
import { REPORT_MEDIA_TYPE, type ReportDocument } from "@erp4/sdk";
import { encodePng } from "@erp4/sdk/png";
import { describe, expect, test } from "vitest";
import { artGenerate, artSelect, artwork, beadBus2Game, theme, themeRecord } from "../../module.ts";
import {
  artworkPng,
  readArtworkPng,
  THEME_PRESETS,
  ThemeRecordParams,
  validateArtworkContent,
  validateThemeContent,
} from "../../src/server/index.ts";
import { attributeProblems } from "./support/attributes.ts";
import { donut, gradient, snowman, tiny } from "./support/images.ts";
import { evidence, failed, runLeaf, runOrchestrated, succeeded, themeInput } from "./support/jobs.ts";

const bytesOf = (text: string) => new TextEncoder().encode(text);
const reportOf = (bytes: Uint8Array | undefined) =>
  JSON.parse(new TextDecoder().decode(bytes ?? new Uint8Array())) as ReportDocument;

describe("theme", () => {
  test("theme_record writes the theme: attributes and JSON content agree, style hint optional", async () => {
    const output = await runLeaf(themeRecord, { title: "红苹果", subject_en: "a red apple", style_hint: "cute" });
    const [item] = output.items;
    expect(item?.attributes).toEqual({ title: "红苹果", subject_en: "a red apple", style_hint: "cute" });
    expect(item?.content).toEqual({
      bytes: bytesOf('{"title":"红苹果","subject_en":"a red apple","style_hint":"cute"}'),
      media_type: "application/json",
    });
    expect(attributeProblems(theme, item?.attributes ?? {})).toEqual([]);
    expect(theme.validate_content?.(item?.content.bytes ?? new Uint8Array(), item?.attributes ?? {})).toEqual([]);
    const plain = (await runLeaf(themeRecord, { title: "小鸡", subject_en: "a chick" })).items[0];
    expect(plain?.attributes).toEqual({ title: "小鸡", subject_en: "a chick" });
    expect(validateThemeContent(plain?.content.bytes ?? new Uint8Array(), plain?.attributes ?? {})).toEqual([]);
  });

  test("theme content is read strictly: bad JSON, unknown or missing fields and disagreement are all refused", () => {
    const attrs = { title: "小鸡", subject_en: "a chick" };
    expect(validateThemeContent(bytesOf("{"), attrs)).toEqual(["内容不是 UTF-8 编码的有效 JSON"]);
    expect(validateThemeContent(Uint8Array.of(0xff, 0xfe), attrs)).toEqual(["内容不是 UTF-8 编码的有效 JSON"]);
    expect(validateThemeContent(bytesOf('{"title":"小鸡","subject_en":"a chick","x":1}'), attrs)).toEqual([
      expect.stringContaining("x"),
    ]);
    expect(validateThemeContent(bytesOf('{"title":"小鸡"}'), attrs)).toEqual([expect.stringMatching(/^subject_en：/)]);
    expect(validateThemeContent(bytesOf('{"title":"小猫","subject_en":"a chick"}'), attrs)).toEqual([
      "title 与属性不一致",
    ]);
    expect(validateThemeContent(bytesOf('{"title":"小鸡","subject_en":"a chick","style_hint":"cute"}'), attrs)).toEqual(
      ["style_hint 与属性不一致"],
    );
  });

  test("the game declares 10–20 complete theme presets of theme_record, distinct and valid", () => {
    expect(beadBus2Game.presets).toBe(THEME_PRESETS);
    expect(THEME_PRESETS.length).toBeGreaterThanOrEqual(10);
    expect(THEME_PRESETS.length).toBeLessThanOrEqual(20);
    expect(new Set(THEME_PRESETS.map((p) => p.key)).size).toBe(THEME_PRESETS.length);
    expect(new Set(THEME_PRESETS.map((p) => p.params.title)).size).toBe(THEME_PRESETS.length);
    for (const preset of THEME_PRESETS) {
      expect(preset.job_type).toBe("bead_bus2.theme_record");
      expect(preset.fill).toBeUndefined();
      expect(ThemeRecordParams.safeParse(preset.params).success, preset.key).toBe(true);
    }
  });
});

describe("art_generate: buy 2 pick 1", () => {
  const run = (
    outcomes: Record<string, ReturnType<typeof succeeded>>,
    evidences: ReturnType<typeof evidence>[],
    row = "p2",
  ) =>
    runOrchestrated(
      artGenerate,
      { row_key: row },
      { inputs: { theme: [themeInput()] }, evidence: evidences, children: outcomes },
    );

  test("two optional image children, one assess step, the admitted candidate nearest the row's center kept", async () => {
    const { output, submitted, steps } = await run({ candidate_1: succeeded("1"), candidate_2: succeeded("2") }, [
      evidence("ev-1", snowman()),
      evidence("ev-2", donut()),
    ]);
    expect(submitted.map((c) => [c.callKey, c.type, c.required])).toEqual([
      ["candidate_1", "images.generate", false],
      ["candidate_2", "images.generate", false],
    ]);
    expect(submitted[0]?.params).toEqual({
      prompt: expect.stringMatching(/^a snowman\. Flat 2D icon[\s\S]*at most 4 distinct colors/),
      size: "1024x1024",
      quality: "low",
    });
    expect(steps).toEqual(["assess"]);
    expect(output.items).toHaveLength(1);
    const [item] = output.items;
    // p2 (64–80 beads, center 72): the donut's 68 beats the snowman's 66.
    expect(item?.attributes).toEqual({
      title: "雪人",
      row_key: "p2",
      tier: "intro",
      width: 10,
      height: 10,
      beads: 68,
      colors: 3,
      min_color_beads: 8,
    });
    expect(attributeProblems(artwork, item?.attributes ?? {})).toEqual([]);
    expect(item?.content.media_type).toBe("image/png");
    expect(artwork.validate_content?.(item?.content.bytes ?? new Uint8Array(), item?.attributes ?? {})).toEqual([]);
    expect(item?.report?.media_type).toBe(REPORT_MEDIA_TYPE);
    const report = reportOf(item?.report?.bytes);
    expect(report.blocks.filter((b) => b.kind === "SECTION").map((b) => b.kind === "SECTION" && b.title)).toEqual([
      "候选 1",
      "候选 2",
    ]);
    expect(report.blocks.at(-1)).toEqual({
      kind: "LIST",
      title: "选择",
      entries: [expect.stringMatching(/^选中候选 2：准入通过的候选里珠子数 68 离区间中心 72 最近/)],
    });
  });

  test("an optional child failing does not stop the Job: the other candidate is used", async () => {
    const { output } = await run({ candidate_1: failed("IMAGE_PROVIDER_REJECTED"), candidate_2: succeeded("2") }, [
      evidence("ev-2", snowman()),
    ]);
    expect(output.items[0]?.attributes).toMatchObject({ beads: 66, colors: 4 });
    const report = reportOf(output.items[0]?.report?.bytes);
    expect(report.blocks.filter((b) => b.kind === "SECTION")).toHaveLength(1);
  });

  test("no image bought: BEAD_BUS2_NO_CANDIDATE (retryable), or IMAGE_PURCHASE_HALTED when spending is unknown", async () => {
    await expect(
      run({ candidate_1: failed("IMAGE_PROVIDER_REJECTED"), candidate_2: failed("IMAGE_PROVIDER_REJECTED") }, []),
    ).rejects.toMatchObject({
      code: "BEAD_BUS2_NO_CANDIDATE",
      detail: "candidate_1 IMAGE_PROVIDER_REJECTED；candidate_2 IMAGE_PROVIDER_REJECTED",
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
      run(
        { candidate_1: succeeded("1"), candidate_2: succeeded("2") },
        [evidence("ev-1", gradient()), evidence("ev-2", tiny())],
        "p1",
      ),
    ).rejects.toMatchObject({
      code: "BEAD_BUS2_ARTWORK_NOT_ADMITTED",
      detail: expect.stringMatching(/^候选 1（ev-1）：背景不是纯色：[^\n]*\n候选 2（ev-2）：主体太小：/),
    });
  });

  test("a child that succeeded without an evidence id is a platform breach, not a quiet skip", async () => {
    await expect(
      runOrchestrated(
        artGenerate,
        { row_key: "p1" },
        {
          inputs: { theme: [themeInput()] },
          children: { candidate_1: { state: "SUCCEEDED", job_id: "j", result: {} }, candidate_2: failed("X") },
        },
      ),
    ).rejects.toThrow("returned no evidence_id");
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
      { evidence: ["ev-1", "ev-2"], row_key: "p2" },
      { inputs: { theme: [themeInput()] }, evidence: evidences },
    );
    const generated = await runOrchestrated(
      artGenerate,
      { row_key: "p2" },
      {
        inputs: { theme: [themeInput()] },
        evidence: evidences,
        children: { candidate_1: succeeded("1"), candidate_2: succeeded("2") },
      },
    );
    expect(selected.items[0]?.content.bytes).toEqual(generated.output.items[0]?.content.bytes);
    expect(selected.items[0]?.attributes).toEqual(generated.output.items[0]?.attributes);
    expect(artSelect.paid).toBeUndefined();
  });

  test("another row re-runs the pipeline for that row; evidence that is gone ends with EVIDENCE_EXPIRED", async () => {
    const one = await runLeaf(
      artSelect,
      { evidence: ["ev-1"], row_key: "p3" },
      { inputs: { theme: [themeInput()] }, evidence: [evidence("ev-1", snowman())] },
    );
    expect(one.items[0]?.attributes).toMatchObject({ row_key: "p3", height: 14, colors: 4, beads: 82 });
    await expect(
      runLeaf(artSelect, { evidence: ["ev-9"], row_key: "p3" }, { inputs: { theme: [themeInput()] } }),
    ).rejects.toMatchObject({ code: "EVIDENCE_EXPIRED" });
  });
});

describe("artwork content", () => {
  const grid = { width: 4, height: 3, rows: ["aaaa", "jjjj", "u..u"] };

  test("palette PNG round trip: transparent cells are empty", () => {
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

  test("attributes must agree with the picture and the row; admission is checked again for the row", () => {
    const evidenceGrid = readArtworkPng(artworkPng(grid));
    expect("grid" in evidenceGrid).toBe(true);
    const attrs = {
      title: "x",
      row_key: "p1",
      tier: "casual",
      width: 4,
      height: 3,
      beads: 9,
      colors: 3,
      min_color_beads: 2,
    };
    expect(validateArtworkContent(artworkPng(grid), attrs)).toEqual([
      "属性 tier 为 casual，曲线行 p1 的档位是 intro",
      "属性 beads 为 9，画作实际为 10",
      "珠子数：要求 52–72，实际 10",
      "每色珠子数：要求 ≥ 4，实际 最少 2",
      expect.stringMatching(/^可派生：/),
    ]);
    expect(validateArtworkContent(artworkPng(grid), { ...attrs, row_key: "zz" })).toEqual([
      "属性 row_key 为 zz，不是曲线行",
    ]);
  });
});
