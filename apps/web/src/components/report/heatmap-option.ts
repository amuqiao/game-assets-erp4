// 纯函数：报告的 HEATMAP 块 → ECharts option（ADR-0042 §12「声谱」）。同输入同输出，不碰 DOM 与主题：
// 色带由调用方给（来自 antd token）。两条轴都按格（category）画：对数等距的频率格因此在轴上等距，即对数刻度。
import type { components } from "@erp4/api-types";
import type { EChartsCoreOption } from "echarts/core";

export type HeatmapBlock = Extract<components["schemas"]["ReportBlock"], { kind: "HEATMAP" }>;

/** 图高：固定；格子多时靠宽度撑开，不靠高度。 */
export const HEATMAP_HEIGHT = 300;

/** 色带（低 → 高强度）。 */
export interface HeatmapColors {
  readonly ramp: readonly string[];
}

/** 频率轴的刻度文字：≥ 1000 Hz 写成 k。 */
export function formatBin(value: number, unit: string): string {
  if (unit === "Hz" && value >= 1000) return `${Number((value / 1000).toFixed(1))}k`;
  return String(value);
}

/** 轴名里括号内的单位（「频率（Hz）」→ Hz）；没有括号就是空。 */
const unitOf = (title: string) => /[（(]([^）)]+)[）)]/.exec(title)?.[1] ?? "";

/** 刻度只显示约 `shown` 个：按格序间隔取。 */
const intervalFor = (count: number, shown: number) => Math.max(0, Math.ceil(count / shown) - 1);

export function heatmapOption(block: HeatmapBlock, colors: HeatmapColors): EChartsCoreOption {
  const xUnit = unitOf(block.x.title);
  const yUnit = unitOf(block.y.title);
  const data = block.z.flatMap((row, yi) =>
    row.map((value, xi) => ({
      value: [xi, yi, value],
      tip: `${block.x.title}：${block.x.bins[xi]}\n${block.y.title}：${block.y.bins[yi]}\n${block.z_range.unit}：${value}`,
    })),
  );
  return {
    animation: false,
    aria: { enabled: true, label: { description: block.summary } },
    grid: { left: 56, right: 24, top: 16, bottom: 88 },
    tooltip: {
      confine: true,
      trigger: "item",
      renderMode: "richText",
      formatter: (params: unknown) => (params as { data: { tip: string } }).data.tip,
    },
    xAxis: {
      type: "category",
      name: block.x.title,
      nameLocation: "middle",
      nameGap: 28,
      data: block.x.bins.map((bin) => formatBin(bin, xUnit)),
      axisLabel: { interval: intervalFor(block.x.bins.length, 10) },
      splitArea: { show: false },
    },
    yAxis: {
      type: "category",
      name: block.y.title,
      nameLocation: "end",
      nameTextStyle: { align: "left" },
      data: block.y.bins.map((bin) => formatBin(bin, yUnit)),
      axisLabel: { interval: intervalFor(block.y.bins.length, 8) },
      splitArea: { show: false },
    },
    visualMap: {
      type: "continuous",
      min: block.z_range.min,
      max: block.z_range.max,
      calculable: false,
      orient: "horizontal",
      left: "center",
      bottom: 4,
      text: [`${block.z_range.max} ${block.z_range.unit}`, `${block.z_range.min}`],
      inRange: { color: [...colors.ramp] },
    },
    series: [
      { type: "heatmap", data, progressive: 0, emphasis: { itemStyle: { borderColor: "#fff", borderWidth: 1 } } },
    ],
  };
}
