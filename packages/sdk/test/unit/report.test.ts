// ReportDocument schema (ADR-0023 §2): the CHART constraints and limits, SECTION.collapsed and summary, and the path-bearing
// problems `reportProblems` gives for report bytes.
import { describe, expect, test } from "vitest";
import {
  AUDIO_LIMITS,
  CHART_LIMITS,
  HEATMAP_LIMITS,
  IMAGES_LIMITS,
  type ReportDocument,
  ReportDocumentSchema,
  reportAudioEvidenceIds,
  reportEvidenceIds,
  reportProblems,
} from "../../src/index.ts";

type Json = Record<string, unknown>;

const percentChart = (over: Json = {}): Json => ({
  kind: "CHART",
  title: "胜率",
  summary: "胜率随步数上升",
  x: { title: "步数", scale: "NUMBER" },
  y: { title: "胜率", scale: "PERCENT" },
  series: [
    {
      name: "候选",
      mark: "LINE",
      points: [
        { x: 1, y: 0.2 },
        { x: 2, y: null },
        { x: 3, y: 0.9 },
      ],
    },
  ],
  ...over,
});
const barChart = (over: Json = {}): Json =>
  percentChart({
    x: { title: "关卡", scale: "CATEGORY", categories: ["a", "b"] },
    y: { title: "次数", scale: "NUMBER" },
    series: [{ name: "n", mark: "BAR", points: [{ x: "a", y: 3 }] }],
    ...over,
  });
const doc = (...blocks: Json[]) => ({ blocks });
const ok = (...blocks: Json[]) => ReportDocumentSchema.safeParse(doc(...blocks)).success;
const message = (chart: Json) => {
  const result = ReportDocumentSchema.safeParse(doc(chart));
  return result.success ? "" : result.error.issues.map((i) => `${i.path.join(".")}:${i.message}`).join("\n");
};

describe("legal documents", () => {
  test("every block kind, a collapsed SECTION, null y on LINE, bands and rules", () => {
    expect(
      ok(
        { kind: "METRIC", label: "a", value: 1 },
        {
          kind: "SECTION",
          title: "明细",
          collapsed: true,
          blocks: [
            percentChart({
              bands: [{ axis: "Y", from: 0.5, name: "目标" }],
              rules: [{ axis: "X", at: 2, name: "线" }],
            }),
            barChart(),
          ],
        },
      ),
    ).toBe(true);
  });

  test("a bullet chart: PERCENT x, one category y, a band and a point", () => {
    expect(
      ok({
        kind: "CHART",
        title: "t",
        summary: "s",
        x: { title: "胜率", scale: "PERCENT" },
        y: { title: "", scale: "CATEGORY", categories: ["本件"] },
        series: [{ name: "实测", mark: "POINT", points: [{ x: 0.4, y: "本件" }] }],
        bands: [{ axis: "X", from: 0.3, to: 0.5, name: "目标" }],
      }),
    ).toBe(true);
  });
});

describe("illegal charts", () => {
  test.each([
    ["CATEGORY axis without categories", percentChart({ x: { title: "x", scale: "CATEGORY" } }), "x.categories"],
    [
      "duplicate categories",
      barChart({ x: { title: "x", scale: "CATEGORY", categories: ["a", "a"] } }),
      "x.categories",
    ],
    [
      "categories on a numeric axis",
      percentChart({ x: { title: "x", scale: "NUMBER", categories: ["a"] } }),
      "x.categories",
    ],
    [
      "coordinate outside the categories",
      barChart({ series: [{ name: "n", mark: "BAR", points: [{ x: "z", y: 1 }] }] }),
      "series.0.points.0.x",
    ],
    [
      "BAR with no CATEGORY axis",
      percentChart({ series: [{ name: "n", mark: "BAR", points: [{ x: 1, y: 0.1 }] }] }),
      "series",
    ],
    [
      "BAR with two CATEGORY axes",
      barChart({
        y: { title: "y", scale: "CATEGORY", categories: ["u"] },
        series: [{ name: "n", mark: "BAR", points: [{ x: "a", y: "u" }] }],
      }),
      "series",
    ],
    [
      "PERCENT value above 1",
      percentChart({ series: [{ name: "n", mark: "POINT", points: [{ x: 1, y: 1.5 }] }] }),
      "series.0.points.0.y",
    ],
    [
      "PERCENT band outside the range",
      percentChart({ bands: [{ axis: "Y", from: 0.5, to: 2, name: "b" }] }),
      "bands.0.to",
    ],
    [
      "rule outside an explicit range",
      percentChart({ x: { title: "x", scale: "NUMBER", min: 0, max: 10 }, rules: [{ axis: "X", at: 11, name: "r" }] }),
      "rules.0.at",
    ],
    ["rule category not on the axis", barChart({ rules: [{ axis: "X", at: "z", name: "r" }] }), "rules.0.at"],
    [
      "null y on a POINT series",
      percentChart({ series: [{ name: "n", mark: "POINT", points: [{ x: 1, y: null }] }] }),
      "series.0.points.0.y",
    ],
    ["band with neither end", percentChart({ bands: [{ axis: "Y", name: "b" }] }), "bands.0"],
    ["band from after to", percentChart({ bands: [{ axis: "Y", from: 0.8, to: 0.2, name: "b" }] }), "bands.0"],
    ["min not below max", percentChart({ x: { title: "x", scale: "NUMBER", min: 5, max: 5 } }), "x"],
    ["no series", percentChart({ series: [] }), "series"],
    [
      "same point normal and highlighted",
      percentChart({
        series: [
          { name: "a", mark: "POINT", points: [{ x: 1, y: 0.5 }] },
          { name: "b", mark: "POINT", emphasis: "HIGHLIGHT", points: [{ x: 1, y: 0.5 }] },
        ],
      }),
      "series.1.points.0",
    ],
    ["unknown field", percentChart({ color: "red" }), ""],
  ])("%s", (_name, chart, path) => {
    expect(ok(chart)).toBe(false);
    expect(message(chart)).toContain(path);
  });

  test("a non-finite coordinate is rejected", () => {
    const chart = percentChart({
      series: [{ name: "n", mark: "POINT", points: [{ x: Number.POSITIVE_INFINITY, y: 0.1 }] }],
    });
    expect(ok(chart)).toBe(false);
  });
});

describe("limits", () => {
  const series = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ name: `s${i}`, mark: "POINT", points: [{ x: i, y: 0.1 }] }));
  test("series, points, bands, rules and text lengths", () => {
    expect(ok(percentChart({ series: series(CHART_LIMITS.series) }))).toBe(true);
    expect(ok(percentChart({ series: series(CHART_LIMITS.series + 1) }))).toBe(false);
    const points = (n: number) => [
      { name: "p", mark: "POINT", points: Array.from({ length: n }, (_, i) => ({ x: i, y: 0.5 })) },
    ];
    expect(ok(percentChart({ series: points(CHART_LIMITS.points) }))).toBe(true);
    expect(message(percentChart({ series: points(CHART_LIMITS.points + 1) }))).toContain("点合计");
    const bands = (n: number) => Array.from({ length: n }, () => ({ axis: "Y", from: 0.1, name: "b" }));
    expect(ok(percentChart({ bands: bands(CHART_LIMITS.bands) }))).toBe(true);
    expect(ok(percentChart({ bands: bands(CHART_LIMITS.bands + 1) }))).toBe(false);
    const rules = (n: number) => Array.from({ length: n }, () => ({ axis: "Y", at: 0.1, name: "r" }));
    expect(ok(percentChart({ rules: rules(CHART_LIMITS.rules) }))).toBe(true);
    expect(ok(percentChart({ rules: rules(CHART_LIMITS.rules + 1) }))).toBe(false);
    expect(ok(percentChart({ title: "t".repeat(CHART_LIMITS.name + 1) }))).toBe(false);
    expect(ok(percentChart({ summary: "s".repeat(CHART_LIMITS.text + 1) }))).toBe(false);
  });

  test("a SECTION summary is one non-empty line of at most the text limit", () => {
    const section = (summary: string) => ({ kind: "SECTION", title: "④ 加难", summary, blocks: [] });
    expect(ok(section("评估 113 次"))).toBe(true);
    expect(ok(section(""))).toBe(false);
    expect(ok(section("s".repeat(CHART_LIMITS.text + 1)))).toBe(false);
  });
});

describe("reportProblems", () => {
  const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  test("valid bytes give no problems", () => {
    expect(reportProblems(bytes(doc(percentChart())))).toEqual([]);
  });
  test("problems carry the field path", () => {
    const bad = percentChart({ series: [{ name: "n", mark: "POINT", points: [{ x: 1, y: 3 }] }] });
    expect(reportProblems(bytes(doc(bad)))).toEqual(["blocks.0.series.0.points.0.y：超出轴范围"]);
  });
  test("bytes that are not JSON are reported, not thrown", () => {
    expect(reportProblems(new TextEncoder().encode("{nope"))[0]).toContain("不是合法的 UTF-8 JSON");
  });
});

describe("IMAGES block", () => {
  // A real 1×1 PNG.
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const inline = (data = png) => ({ kind: "INLINE", media_type: "image/png", data });
  const images = (...list: Json[]): Json => ({ kind: "IMAGES", title: "链路", images: list });
  const tile = (source: Json, over: Json = {}): Json => ({ label: "原图 1", source, ...over });

  test("evidence and inline PNG sources, highlight and caption are accepted, also inside a SECTION", () => {
    const block = images(
      tile({ kind: "EVIDENCE", evidence_id: "e1" }),
      tile(inline(), { caption: "损失 0.3", highlight: true }),
    );
    expect(ok(block)).toBe(true);
    expect(ok({ kind: "SECTION", title: "⑦", blocks: [block] })).toBe(true);
  });

  test("an inline image must be base64 of a PNG within the size limit", () => {
    expect(message(images(tile(inline("not base64!"))))).toMatch(/base64/);
    expect(message(images(tile(inline(btoa("GIF89a-not-a-png")))))).toMatch(/PNG/);
    const big = btoa(
      String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a) + "x".repeat(IMAGES_LIMITS.inlineBytes),
    );
    expect(message(images(tile(inline(big))))).toMatch(/上限/);
  });

  test("count and text limits; no empty block, no unknown source", () => {
    expect(ok(images())).toBe(false);
    expect(ok(images(...Array.from({ length: IMAGES_LIMITS.images + 1 }, () => tile(inline()))))).toBe(false);
    expect(ok(images(tile(inline(), { label: "x".repeat(IMAGES_LIMITS.label + 1) })))).toBe(false);
    expect(ok(images(tile({ kind: "URL", url: "https://x" })))).toBe(false);
  });

  test("reportEvidenceIds lists referenced evidence once, nested sections included", () => {
    const report = ReportDocumentSchema.parse(
      doc(images(tile({ kind: "EVIDENCE", evidence_id: "a" }), tile(inline())), {
        kind: "SECTION",
        title: "s",
        blocks: [images(tile({ kind: "EVIDENCE", evidence_id: "b" }), tile({ kind: "EVIDENCE", evidence_id: "a" }))],
      }),
    ) as ReportDocument;
    expect(reportEvidenceIds(report)).toEqual(["a", "b"]);
  });
});

describe("AUDIO block", () => {
  const clip = (evidenceId: string, over: Json = {}): Json => ({
    label: "候选 1",
    source: { kind: "AUDIO_EVIDENCE", evidence_id: evidenceId },
    ...over,
  });
  const audio = (...list: Json[]): Json => ({ kind: "AUDIO", title: "试听", clips: list });

  test("audio evidence clips with caption and highlight are accepted, also inside a SECTION", () => {
    const block = audio(clip("a"), clip("b", { caption: "更好", highlight: true }));
    expect(ok(block)).toBe(true);
    expect(ok({ kind: "SECTION", title: "s", blocks: [block] })).toBe(true);
  });

  test("no empty block, no other source kind, text and count limits", () => {
    expect(ok(audio())).toBe(false);
    expect(ok(audio({ label: "x", source: { kind: "EVIDENCE", evidence_id: "a" } }))).toBe(false);
    expect(ok(audio(clip("a", { label: "x".repeat(AUDIO_LIMITS.label + 1) })))).toBe(false);
    expect(ok(audio(...Array.from({ length: AUDIO_LIMITS.clips + 1 }, (_, i) => clip(`e${i}`))))).toBe(false);
  });

  test("reportAudioEvidenceIds lists clips once, nested sections included, and ignores image evidence", () => {
    const report = ReportDocumentSchema.parse(
      doc(
        audio(clip("a"), clip("b")),
        {
          kind: "IMAGES",
          images: [{ label: "图", source: { kind: "EVIDENCE", evidence_id: "img" } }],
        },
        { kind: "SECTION", title: "s", blocks: [audio(clip("c"), clip("a"))] },
      ),
    ) as ReportDocument;
    expect(reportAudioEvidenceIds(report)).toEqual(["a", "b", "c"]);
    expect(reportEvidenceIds(report)).toEqual(["img"]);
  });
});

describe("HEATMAP block", () => {
  const heat = (over: Json = {}): Json => ({
    kind: "HEATMAP",
    title: "声谱",
    summary: "能量集中在低频",
    view: "SPECTROGRAM",
    x: { title: "时间（ms）", bins: [10, 20, 30] },
    y: { title: "频率（Hz）", bins: [100, 1000] },
    z: [
      [-10, -20, -30],
      [-90, 0, -50],
    ],
    z_range: { min: -90, max: 0, unit: "dB" },
    ...over,
  });
  const ok = (block: Json) => ReportDocumentSchema.safeParse({ blocks: [block] }).success;

  test("a well-formed spectrogram is accepted, with or without a view, also inside a SECTION", () => {
    expect(ok(heat())).toBe(true);
    const { view: _view, ...plain } = heat();
    expect(ok(plain)).toBe(true);
    expect(ok({ kind: "SECTION", title: "s", blocks: [heat()] })).toBe(true);
  });

  test("the view is a platform enum", () => {
    expect(ok(heat({ view: "WATERFALL" }))).toBe(false);
  });

  test("z must match the bins, be whole numbers and stay inside z_range", () => {
    expect(ok(heat({ z: [[-10, -20, -30]] }))).toBe(false);
    expect(
      ok(
        heat({
          z: [
            [-10, -20],
            [-1, -2],
          ],
        }),
      ),
    ).toBe(false);
    expect(
      ok(
        heat({
          z: [
            [-10.5, -20, -30],
            [-1, -2, -3],
          ],
        }),
      ),
    ).toBe(false);
    expect(
      ok(
        heat({
          z: [
            [-10, -20, 5],
            [-1, -2, -3],
          ],
        }),
      ),
    ).toBe(false);
    expect(ok(heat({ z_range: { min: 0, max: 0, unit: "dB" } }))).toBe(false);
  });

  test("bins must ascend and the grid has an upper limit", () => {
    expect(ok(heat({ x: { title: "t", bins: [10, 10, 30] } }))).toBe(false);
    const grid = (columns: number, rows: number) =>
      heat({
        x: { title: "t", bins: Array.from({ length: columns }, (_, i) => i) },
        y: { title: "f", bins: Array.from({ length: rows }, (_, i) => i) },
        z: Array.from({ length: rows }, () => new Array(columns).fill(-3)),
      });
    expect(ok(grid(HEATMAP_LIMITS.columns, HEATMAP_LIMITS.rows))).toBe(true);
    expect(ok(grid(HEATMAP_LIMITS.columns + 1, 2))).toBe(false);
    expect(ok(grid(2, HEATMAP_LIMITS.rows + 1))).toBe(false);
  });

  test("reportProblems names the offending cell", () => {
    const bytes = new TextEncoder().encode(
      JSON.stringify({
        blocks: [
          heat({
            z: [
              [-10, -20, 5],
              [-1, -2, -3],
            ],
          }),
        ],
      }),
    );
    expect(reportProblems(bytes).join("\n")).toContain("blocks.0.z.0.2");
  });
});
