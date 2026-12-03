// ReportDocument schema (ADR-0023 §2): the CHART constraints and limits, SECTION.collapsed and summary, and the path-bearing
// problems `reportProblems` gives for report bytes.
import { describe, expect, test } from "vitest";
import { CHART_LIMITS, ReportDocumentSchema, reportProblems } from "../../src/index.ts";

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
