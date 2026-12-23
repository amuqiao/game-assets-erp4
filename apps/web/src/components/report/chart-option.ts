// 纯函数：报告的 CHART 块 → ECharts option（ADR-0023 §2、ADR-0032 §2）。同输入同输出，不碰 DOM 与主题：
// 颜色由调用方给（来自 antd token），文字与轴线样式走 ChartView 的主题。整份 option 配 `notMerge: true` 下发。
import type { components } from "@erp4/api-types";
import type { EChartsCoreOption } from "echarts/core";

export type ChartBlock = Extract<components["schemas"]["ReportBlock"], { kind: "CHART" }>;
type Axis = ChartBlock["x"];
type Series = ChartBlock["series"][number];
type Coordinate = number | string | null;

/** 语义色：NORMAL 按序列声明顺序取 `categories`（ADR-0035 §2 的分类色），MUTED 为灰，HIGHLIGHT 为强调色。 */
export interface ChartColors {
  readonly categories: readonly string[];
  readonly muted: string;
  readonly highlight: string;
}

const MARK_TYPE = { LINE: "line", POINT: "scatter", BAR: "bar" } as const;
const percent = (value: number) => `${Number((value * 100).toFixed(1))}%`;

/** 坐标值的显示文字：PERCENT 轴显示为百分比，null（断线）显示为破折号。 */
export function formatCoordinate(axis: Axis, value: Coordinate): string {
  if (value === null) return "—";
  return axis.scale === "PERCENT" && typeof value === "number" ? percent(value) : String(value);
}

/** 轴的显示范围：PERCENT 缺省 [0, 1]，NUMBER 只在给了时固定，CATEGORY 无范围。 */
function rangeOf(axis: Axis): { min?: number; max?: number } {
  if (axis.scale === "CATEGORY") return {};
  const base = axis.scale === "PERCENT" ? { min: 0, max: 1 } : {};
  const min = axis.min ?? base.min;
  const max = axis.max ?? base.max;
  return { ...(min === undefined ? {} : { min }), ...(max === undefined ? {} : { max }) };
}

/** X 轴名居中放在刻度下方；Y 轴名放在轴顶端横排，避免与长短不一的刻度文字重叠。 */
function axisOption(axis: Axis, side: "X" | "Y", nameGap = 12) {
  const range = rangeOf(axis);
  return {
    type: axis.scale === "CATEGORY" ? "category" : "value",
    name: axis.title,
    ...(side === "X"
      ? { nameLocation: "middle", nameGap: 30 }
      : { nameLocation: "end", nameGap, nameTextStyle: { align: "left" } }),
    ...(axis.scale === "CATEGORY" ? { data: axis.categories ?? [] } : range),
    ...(axis.scale === "PERCENT" ? { axisLabel: { formatter: percent } } : {}),
  };
}

function seriesColor(series: Series, index: number, colors: ChartColors): string {
  if (series.emphasis === "MUTED") return colors.muted;
  if (series.emphasis === "HIGHLIGHT") return colors.highlight;
  return colors.categories[index % colors.categories.length] ?? colors.highlight;
}

/** 区间带缺的一端取该轴的范围；轴没有固定范围时取该轴上所有数值坐标的极值（图随数据自动撑开）。 */
function extentOf(chart: ChartBlock, side: "X" | "Y"): { min: number; max: number } {
  const axis = side === "X" ? chart.x : chart.y;
  const range = rangeOf(axis);
  const values: number[] = [];
  for (const series of chart.series)
    for (const point of series.points) {
      const value = side === "X" ? point.x : point.y;
      if (typeof value === "number") values.push(value);
    }
  for (const band of chart.bands ?? [])
    if (band.axis === side) values.push(...[band.from, band.to].filter((v) => v !== undefined));
  for (const rule of chart.rules ?? []) if (rule.axis === side && typeof rule.at === "number") values.push(rule.at);
  return { min: range.min ?? Math.min(...values), max: range.max ?? Math.max(...values) };
}

function markers(chart: ChartBlock, colors: ChartColors) {
  const bands = (chart.bands ?? []).map((band) => {
    const extent = extentOf(chart, band.axis);
    const key = band.axis === "X" ? "xAxis" : "yAxis";
    // 横向带（Y 轴上的区间）横跨整个绘图区，标签放左上角：数据向区间收敛的一端在右（最强玩家的柱顶值、折线末端标注），
    // 放右上角会与它们重叠；竖向带标签居中在顶部。
    const label = { position: band.axis === "Y" ? "insideTopLeft" : "insideTop" };
    return [{ name: band.name, label, [key]: band.from ?? extent.min }, { [key]: band.to ?? extent.max }];
  });
  // 横线（Y 轴上的标注线）的文字放在线的右端上方、绘图区以内，免得越出右边界被裁掉；竖线文字在线顶端。
  const rules = (chart.rules ?? []).map((rule) => ({
    name: rule.name,
    label: { position: rule.axis === "Y" ? "insideEndTop" : "end" },
    [rule.axis === "X" ? "xAxis" : "yAxis"]: rule.at,
  }));
  return {
    ...(bands.length === 0
      ? {}
      : {
          markArea: {
            silent: true,
            itemStyle: { color: colors.highlight, opacity: 0.12 },
            label: { show: true, color: colors.highlight },
            data: bands,
          },
        }),
    ...(rules.length === 0
      ? {}
      : {
          markLine: {
            silent: true,
            symbol: "none",
            lineStyle: { type: "dashed", color: colors.muted },
            label: { formatter: "{b}" },
            data: rules,
          },
        }),
  };
}

/** 直接标注时单个点最多标几个；点更多时只靠区间带、标注线与悬停（ADR-0023 §2）。 */
export const LABELED_POINTS = 12;

/** 数值落在哪条轴：BAR 与 POINT 取非类别轴（两条都是数轴时取 Y）。 */
const valueSide = (chart: ChartBlock): "X" | "Y" =>
  chart.y.scale === "CATEGORY" && chart.x.scale !== "CATEGORY" ? "X" : "Y";

function valueText(chart: ChartBlock, point: Series["points"][number]): string {
  return valueSide(chart) === "X" ? formatCoordinate(chart.x, point.x) : formatCoordinate(chart.y, point.y);
}

/**
 * 直接标注（ADR-0023 §2）：BAR 每根柱标值；POINT 点数 ≤ LABELED_POINTS 且不是 MUTED 时，单序列标值、多序列标序列名，
 * HIGHLIGHT 总标（图里有折线时点的标注在上方，否则在右侧）；LINE 在末端标「序列名 末值」（单序列只标末值）。标注文字预先放进数据项，formatter 只读它。
 */
function labelOf(series: Series, chart: ChartBlock): { show: boolean; position?: string; formatter?: unknown } {
  const horizontal = valueSide(chart) === "X";
  if (series.mark === "BAR") return { show: true, position: horizontal ? "right" : "top", formatter: labelFormatter };
  if (series.mark === "LINE") return { show: false };
  const shown =
    series.emphasis === "HIGHLIGHT" || (series.emphasis !== "MUTED" && series.points.length <= LABELED_POINTS);
  // 有折线时右侧归折线末端标注：点的标注放上方，免得与末端标注挤在一起。
  const position = chart.series.some((s) => s.mark === "LINE") ? "top" : "right";
  return shown ? { show: true, position, formatter: labelFormatter } : { show: false };
}

const labelFormatter = (params: unknown): string => (params as { data: { text: string } }).data.text;

function endLabelOf(series: Series, chart: ChartBlock) {
  const last = [...series.points].reverse().find((point) => point.y !== null);
  if (series.mark !== "LINE" || last === undefined) return {};
  const value = valueText(chart, last);
  return { endLabel: { show: true, formatter: chart.series.length > 1 ? `${series.name} ${value}` : value } };
}

/**
 * 几条 BAR 序列在类别上互不重叠（如「主色 / 点缀色」「真题材 / 干扰题材」把同一组类别分成几类上色）时，柱子叠在
 * 类别的同一位置，不按分组柱各占一格：否则每个类别都空出别的序列的位置，柱子偏到一边。
 */
export function barsDisjoint(chart: ChartBlock): boolean {
  const bars = chart.series.filter((s) => s.mark === "BAR");
  if (bars.length < 2) return false;
  const side = valueSide(chart) === "X" ? "y" : "x";
  const seen = new Set<string>();
  for (const series of bars)
    for (const point of series.points) {
      const key = String(point[side]);
      if (seen.has(key)) return false;
      seen.add(key);
    }
  return true;
}

function seriesOption(series: Series, index: number, chart: ChartBlock, colors: ChartColors) {
  const color = seriesColor(series, index, colors);
  const highlighted = series.emphasis === "HIGHLIGHT";
  const many = chart.series.length > 1 && series.mark === "POINT";
  return {
    name: series.name,
    type: MARK_TYPE[series.mark],
    data: series.points.map((point) => ({
      value: [point.x, point.y],
      tip: tipOf(chart, series, point),
      text: many ? series.name : valueText(chart, point),
    })),
    label: labelOf(series, chart),
    // 标签互相压住时隐藏后画的那个（ECharts LabelLayout），不让数字叠成一团。
    labelLayout: { hideOverlap: true },
    ...endLabelOf(series, chart),
    color,
    z: highlighted ? 4 : series.emphasis === "MUTED" ? 1 : 2,
    ...(series.mark === "LINE" ? { connectNulls: false, lineStyle: { width: highlighted ? 3 : 2 } } : {}),
    ...(series.mark === "POINT" ? { symbolSize: highlighted ? 12 : 8 } : {}),
    ...(series.mark === "BAR" && barsDisjoint(chart) ? { barGap: "-100%" } : {}),
    ...(index === 0 ? markers(chart, colors) : {}),
  };
}

/** richText 的 tooltip 读数据项里预先拼好的文字：序列名、坐标，有说明再加一行；纯文字，`name` 与 `note` 不会被当作标记。 */
const tooltipFormatter = (params: unknown): string => (params as { data: { tip: string } }).data.tip;

function tipOf(chart: ChartBlock, series: Series, point: Series["points"][number]): string {
  return [
    series.name,
    `${chart.x.title}：${formatCoordinate(chart.x, point.x)}`,
    `${chart.y.title}：${formatCoordinate(chart.y, point.y)}`,
    ...(point.note === undefined ? [] : [point.note]),
  ].join("\n");
}

/** 图高：纵轴是类别时按类别数定（每类 48px，加标题、横轴与图例的 120px），最高 320；其他图固定 320。 */
export function chartHeight(chart: ChartBlock): number {
  if (chart.y.scale !== "CATEGORY") return 320;
  return Math.min(320, 120 + 48 * (chart.y.categories?.length ?? 1) + (chart.series.length > 1 ? 24 : 0));
}

/** 纵轴名要不要抬高一行：纵轴是类别，或有竖柱（柱顶标值可能顶到轴顶）。 */
const raisedAxisName = (chart: ChartBlock) =>
  chart.y.scale === "CATEGORY" || (valueSide(chart) === "Y" && chart.series.some((s) => s.mark === "BAR"));

export function chartOption(chart: ChartBlock, colors: ChartColors): EChartsCoreOption {
  return {
    animation: false,
    aria: { enabled: true, label: { description: chart.summary } },
    title: { text: chart.title, left: "center", textStyle: { fontSize: 14 } },
    grid: {
      containLabel: true,
      // 纵轴是类别时类别文字长、绘图区靠右，轴名正好落在居中的标题下面；竖柱的柱顶数值顶到轴顶时会压住轴名：
      // 这两种都多留一行，把轴名抬高。
      top: raisedAxisName(chart) ? 76 : 56,
      left: 16,
      right: chart.series.some((s) => s.mark === "LINE") ? 96 : 40,
      bottom: chart.series.length > 1 ? 56 : 32,
    },
    legend: {
      type: "scroll",
      show: chart.series.length > 1,
      bottom: 0,
      textStyle: { width: 180, overflow: "truncate" },
    },
    tooltip: { confine: true, trigger: "item", renderMode: "richText", formatter: tooltipFormatter },
    xAxis: axisOption(chart.x, "X"),
    yAxis: axisOption(chart.y, "Y", raisedAxisName(chart) && chart.y.scale !== "CATEGORY" ? 28 : 12),
    series: chart.series.map((series, index) => seriesOption(series, index, chart, colors)),
  };
}
