// 报告 CHART 块 → ECharts option 的纯函数（ADR-0032 §2）：语义色、区间带、标注线、断线、tooltip 与 aria。
import { expect, test } from "vitest";
import {
  barsDisjoint,
  type ChartBlock,
  type ChartColors,
  chartHeight,
  chartOption,
  formatCoordinate,
  LABELED_POINTS,
} from "../src/components/report/chart-option.ts";

const colors: ChartColors = { categories: ["#c0", "#c1", "#c2"], muted: "#grey", highlight: "#hi" };

const chart = (over: Partial<ChartBlock> = {}): ChartBlock => ({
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
        { x: 1, y: 0.2, note: "<b>起点</b>" },
        { x: 2, y: null },
        { x: 3, y: 0.9 },
      ],
    },
    { name: "撤回", mark: "POINT", emphasis: "MUTED", points: [{ x: 1, y: 0.1 }] },
    { name: "选中", mark: "POINT", emphasis: "HIGHLIGHT", points: [{ x: 3, y: 0.9 }] },
    { name: "第四", mark: "LINE", points: [{ x: 1, y: 0.3 }] },
  ],
  ...over,
});

type Opt = {
  aria: { label: { description: string } };
  tooltip: { renderMode: string; formatter: (p: unknown) => string };
  xAxis: Record<string, unknown>;
  yAxis: Record<string, unknown>;
  series: Record<string, unknown>[];
  legend: { show: boolean };
};
const build = (block: ChartBlock) => chartOption(block, colors) as unknown as Opt;

test("same input, same output", () => {
  expect(chartOption(chart(), colors)).toEqual(chartOption(chart(), colors));
});

test("emphasis is semantic: NORMAL takes the category colour by declaration order, MUTED grey, HIGHLIGHT the accent", () => {
  const { series } = build(chart());
  expect(series.map((s) => s.color)).toEqual(["#c0", "#grey", "#hi", "#c0"]);
  expect(series.map((s) => s.type)).toEqual(["line", "scatter", "scatter", "line"]);
});

test("a null y is kept and the line is not connected across it", () => {
  const first = build(chart()).series[0] as { connectNulls: boolean; data: { value: unknown[] }[] };
  expect(first.connectNulls).toBe(false);
  expect(first.data.map((d) => d.value)).toEqual([
    [1, 0.2],
    [2, null],
    [3, 0.9],
  ]);
});

test("PERCENT axes default to [0, 1] and show percentages; CATEGORY axes carry their categories", () => {
  const percent = build(chart()).yAxis as { min: number; max: number; axisLabel: { formatter: (v: number) => string } };
  expect([percent.min, percent.max, percent.axisLabel.formatter(0.256)]).toEqual([0, 1, "25.6%"]);
  const category = build(chart({ x: { title: "关", scale: "CATEGORY", categories: ["a", "b"] } })).xAxis;
  expect(category).toMatchObject({ type: "category", data: ["a", "b"] });
  expect(category).not.toHaveProperty("min");
});

test("bands become markArea and rules markLine on the first series; a missing band end falls to the axis range", () => {
  const block = chart({
    bands: [
      { axis: "Y", from: 0.5, name: "目标" },
      { axis: "X", to: 2, name: "早期" },
    ],
    rules: [{ axis: "X", at: 2, name: "换起点" }],
  });
  const first = build(block).series[0] as {
    markArea: { data: unknown[] };
    markLine: { data: unknown[]; lineStyle: { type: string } };
  };
  expect(first.markArea.data).toEqual([
    [{ name: "目标", label: { position: "insideTopLeft" }, yAxis: 0.5 }, { yAxis: 1 }],
    [{ name: "早期", label: { position: "insideTop" }, xAxis: 1 }, { xAxis: 2 }],
  ]);
  expect(first.markLine.data).toEqual([{ name: "换起点", label: { position: "end" }, xAxis: 2 }]);
  expect(first.markLine.lineStyle.type).toBe("dashed");
  expect(build(block).series[1]).not.toHaveProperty("markArea");
});

test("tooltip is rich text built from plain strings; aria describes with the summary; a legend only for several series", () => {
  const option = build(chart());
  expect(option.tooltip.renderMode).toBe("richText");
  const tip = option.tooltip.formatter({ data: (option.series[0] as { data: unknown[] }).data[0] });
  expect(tip).toBe("候选\n步数：1\n胜率：20%\n<b>起点</b>");
  expect(option.aria.label.description).toBe("胜率随步数上升");
  expect(option.legend).toMatchObject({ show: true, type: "scroll" });
  expect(option.tooltip).toMatchObject({ confine: true });
  expect(build(chart({ series: [chart().series[0] as ChartBlock["series"][number]] })).legend.show).toBe(false);
});

test("formatCoordinate shows percentages, dashes for null and text as is", () => {
  const percent = { title: "p", scale: "PERCENT" } as const;
  expect(formatCoordinate(percent, 0.5)).toBe("50%");
  expect(formatCoordinate(percent, null)).toBe("—");
  expect(formatCoordinate({ title: "c", scale: "CATEGORY" }, "甲")).toBe("甲");
});

test("a category y axis sizes the chart by its categories, never taller than a value chart", () => {
  const categories = (n: number) =>
    chart({
      y: { title: "候选", scale: "CATEGORY", categories: Array.from({ length: n }, (_, i) => `候选 ${i + 1}`) },
    });
  const full = chartHeight(chart());
  expect(chartHeight(categories(1))).toBeLessThan(chartHeight(categories(4)));
  expect(chartHeight(categories(4))).toBeLessThanOrEqual(full);
  expect(chartHeight(categories(40))).toBe(full);
});

type LabeledSeries = { label: { show: boolean; position?: string }; data: { text: string }[]; endLabel?: unknown };
const seriesOf = (option: object) => (option as { series: LabeledSeries[] }).series;

test("values sit on the figure: bars show theirs, a line its last value, muted points none (ADR-0023 §2)", () => {
  const option = chartOption(chart(), colors);
  const [line, muted, chosen] = seriesOf(option);
  expect(line?.endLabel).toMatchObject({ show: true, formatter: "候选 90%" });
  expect(muted?.label.show).toBe(false);
  expect(chosen?.label.show).toBe(true);
  // 多序列的点标序列名，单序列标值。
  expect(chosen?.data[0]?.text).toBe("选中");
  // 有折线时右侧留给折线末端标注，点的标注在上方；没有折线的散点标在右侧。
  expect(chosen?.label.position).toBe("top");
  const scatter = chart({ series: [{ name: "冰冻", mark: "POINT", points: [{ x: 1, y: 2 }] }] });
  expect(seriesOf(chartOption(scatter, colors))[0]?.label.position).toBe("right");
  const bars = chart({
    x: { title: "玩家", scale: "CATEGORY", categories: ["随机", "L2"] },
    series: [
      {
        name: "胜率",
        mark: "BAR",
        points: [
          { x: "随机", y: 0.09 },
          { x: "L2", y: 0.582 },
        ],
      },
    ],
  });
  const [bar] = seriesOf(chartOption(bars, colors));
  expect(bar?.label).toMatchObject({ show: true, position: "top" });
  expect(bar?.data.map((d) => d.text)).toEqual(["9%", "58.2%"]);
});

test("points beyond the labeled limit are left to the bands, rules and hover", () => {
  const many = chart({
    series: [
      {
        name: "加测",
        mark: "POINT",
        points: Array.from({ length: LABELED_POINTS + 1 }, (_, i) => ({ x: i, y: 0.5 })),
      },
    ],
  });
  expect(seriesOf(chartOption(many, colors))[0]?.label.show).toBe(false);
});

test("bar series that split the categories between them share one slot per category; grouped bars keep their own", () => {
  const split = chart({
    x: { title: "颜色", scale: "CATEGORY", categories: ["黑", "红", "灰"] },
    y: { title: "珠子数", scale: "NUMBER" },
    series: [
      {
        name: "主色",
        mark: "BAR",
        points: [
          { x: "黑", y: 120 },
          { x: "红", y: 60 },
        ],
      },
      { name: "点缀色", mark: "BAR", emphasis: "HIGHLIGHT", points: [{ x: "灰", y: 20 }] },
    ],
  });
  expect(barsDisjoint(split)).toBe(true);
  expect(seriesOf(chartOption(split, colors)).map((s) => (s as { barGap?: string }).barGap)).toEqual([
    "-100%",
    "-100%",
  ]);
  const grouped = chart({
    x: { title: "玩家", scale: "CATEGORY", categories: ["L1", "L2"] },
    series: [
      {
        name: "快测",
        mark: "BAR",
        points: [
          { x: "L1", y: 0.4 },
          { x: "L2", y: 0.5 },
        ],
      },
      { name: "精测", mark: "BAR", points: [{ x: "L1", y: 0.45 }] },
    ],
  });
  expect(barsDisjoint(grouped)).toBe(false);
  expect(seriesOf(chartOption(grouped, colors)).map((s) => (s as { barGap?: string }).barGap)).toEqual([
    undefined,
    undefined,
  ]);
});

test("a category y axis or upright bars leave a row under the title, so the axis name clears titles and bar values", () => {
  const grid = (c: ChartBlock) => (chartOption(c, colors) as { grid: { top: number } }).grid.top;
  const horizontal = chart({
    x: { title: "概率", scale: "PERCENT" },
    y: { title: "标签", scale: "CATEGORY", categories: ["a cat"] },
    series: [{ name: "概率", mark: "BAR", points: [{ x: 0.4, y: "a cat" }] }],
  });
  expect(grid(horizontal)).toBeGreaterThan(grid(chart()));
  const upright = chart({
    x: { title: "颜色", scale: "CATEGORY", categories: ["黑"] },
    series: [{ name: "遮挡度", mark: "BAR", points: [{ x: "黑", y: 1 }] }],
  });
  expect(grid(upright)).toBeGreaterThan(grid(chart()));
  const yAxis = (c: ChartBlock) => (chartOption(c, colors) as { yAxis: { nameGap: number } }).yAxis.nameGap;
  expect(yAxis(upright)).toBeGreaterThan(yAxis(chart()));
});
