// 报告的 CHART 块（ADR-0023 §2、ADR-0032 §2）：自写的薄 hook 管 ECharts 实例的 init / dispose、`setTheme`（跟随 antd
// 暗色）与 ResizeObserver（库内没有）；option 由纯函数 `chartOption` 生成，整份 `notMerge` 下发。图下方可展开数据表。
// 按需引入 echarts/core 与 SVG 渲染器；本文件由 ReportView 懒加载，所以只在报告里有图时才下载。

import type { GlobalToken } from "antd";
import { Alert, Collapse, Flex, Table, Typography, theme } from "antd";
import { BarChart, LineChart, ScatterChart } from "echarts/charts";
import {
  AriaComponent,
  GridComponent,
  LegendComponent,
  MarkAreaComponent,
  MarkLineComponent,
  TitleComponent,
  TooltipComponent,
} from "echarts/components";
import { type ECharts, type EChartsCoreOption, init, use } from "echarts/core";
import { SVGRenderer } from "echarts/renderers";
import { useEffect, useMemo, useRef, useState } from "react";
import { ENUM_COLORS } from "../status-tag.tsx";
import { type ChartBlock, type ChartColors, chartHeight, chartOption, formatCoordinate } from "./chart-option.ts";

use([
  LineChart,
  ScatterChart,
  BarChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  TitleComponent,
  MarkAreaComponent,
  MarkLineComponent,
  AriaComponent,
  SVGRenderer,
]);

/** 语义色取自 antd token：分类色为 ADR-0035 §2 的 `ENUM_COLORS`，强调色为主色，灰取四级文字色。 */
function colorsOf(token: GlobalToken): ChartColors {
  return {
    categories: ENUM_COLORS.map((name) => token[name]),
    muted: token.colorTextQuaternary,
    highlight: token.colorPrimary,
  };
}

/** 文字、轴线与背景跟随 antd token（暗色切换时 `setTheme`），不写死颜色。 */
function themeOf(token: GlobalToken): object {
  const axis = {
    axisLine: { lineStyle: { color: token.colorBorder } },
    axisTick: { lineStyle: { color: token.colorBorder } },
    axisLabel: { color: token.colorTextSecondary },
    nameTextStyle: { color: token.colorTextSecondary },
    splitLine: { lineStyle: { color: token.colorSplit } },
  };
  return {
    color: colorsOf(token).categories,
    backgroundColor: "transparent",
    textStyle: { color: token.colorText, fontFamily: token.fontFamily },
    title: { textStyle: { color: token.colorText } },
    legend: { textStyle: { color: token.colorTextSecondary } },
    categoryAxis: axis,
    valueAxis: axis,
    tooltip: { backgroundColor: token.colorBgElevated, textStyle: { color: token.colorText } },
  };
}

/** 实例的生命周期：挂载时 init、卸载时 dispose；容器尺寸变化时 resize。 */
function useChart(
  box: React.RefObject<HTMLDivElement | null>,
  chartTheme: object,
  height: number,
  onError: (error: Error) => void,
) {
  const chart = useRef<ECharts | null>(null);
  const appliedTheme = useRef<object>(chartTheme);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 实例只建一次；主题变化走下面的 setTheme
  useEffect(() => {
    const element = box.current;
    if (element === null) return;
    try {
      chart.current = init(element, chartTheme, { renderer: "svg", height });
    } catch (error) {
      onError(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    const observer = new ResizeObserver(() => chart.current?.resize());
    observer.observe(element);
    return () => {
      observer.disconnect();
      chart.current?.dispose();
      chart.current = null;
    };
  }, []);
  return (option: EChartsCoreOption) => {
    const instance = chart.current;
    if (instance === null) return;
    if (appliedTheme.current !== chartTheme) {
      instance.setTheme(chartTheme);
      appliedTheme.current = chartTheme;
    }
    instance.setOption(option, { notMerge: true });
  };
}

function DataTable({ block }: { readonly block: ChartBlock }) {
  const rows = block.series.flatMap((series) =>
    series.points.map((point) => ({
      series: series.name,
      x: formatCoordinate(block.x, point.x),
      y: formatCoordinate(block.y, point.y),
      note: point.note ?? "",
    })),
  );
  return (
    <Table
      size="small"
      pagination={rows.length > 50 ? { pageSize: 50, showSizeChanger: false } : false}
      rowKey={(row) => `${rows.indexOf(row)}`}
      dataSource={rows}
      columns={[
        { key: "series", dataIndex: "series", title: "序列" },
        { key: "x", dataIndex: "x", title: block.x.title || "横轴" },
        { key: "y", dataIndex: "y", title: block.y.title || "纵轴" },
        { key: "note", dataIndex: "note", title: "说明" },
      ]}
    />
  );
}

export default function ChartView({ block }: { readonly block: ChartBlock }) {
  const { token } = theme.useToken();
  const box = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<Error | null>(null);
  const chartTheme = useMemo(() => themeOf(token), [token]);
  const option = useMemo(() => chartOption(block, colorsOf(token)), [block, token]);
  const height = chartHeight(block);
  const apply = useChart(box, chartTheme, height, setError);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `apply` 每次渲染都是新函数，数据与主题才是依赖
  useEffect(() => {
    try {
      apply(option);
    } catch (failure) {
      setError(failure instanceof Error ? failure : new Error(String(failure)));
    }
  }, [option, chartTheme]);
  return (
    <Flex vertical gap={4}>
      {error === null ? (
        <div ref={box} style={{ width: "100%", height }} />
      ) : (
        <Alert type="error" showIcon title={`图表渲染失败：${error.message}`} description={block.summary} />
      )}
      <Collapse
        ghost
        size="small"
        items={[
          {
            key: "data",
            label: <Typography.Text type="secondary">数据表</Typography.Text>,
            children: <DataTable block={block} />,
          },
        ]}
      />
    </Flex>
  );
}
