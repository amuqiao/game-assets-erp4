// 报告里的图表块：图表库只在报告里有图时才下载（懒加载）；占位与图同高，图晚到时不把后面的内容（和已定位的步）往下推。
// 下载失败显式显示错误与 `summary`（不留空白）。从 report-view.tsx 拆出，守它的行数上限。
import { Alert, Spin } from "antd";
import { lazy, Suspense } from "react";
import { type ChartBlock, chartHeight } from "./chart-option.ts";
import { HEATMAP_HEIGHT, type HeatmapBlock } from "./heatmap-option.ts";

const ChartView = lazy(() =>
  import("./chart-view.tsx").catch((error: unknown) => ({
    default: ({ block }: { readonly block: ChartBlock | HeatmapBlock }) => (
      <Alert
        type="error"
        showIcon
        title={`图表加载失败：${error instanceof Error ? error.message : String(error)}`}
        description={block.summary}
      />
    ),
  })),
);

export function LazyChart({ block }: { readonly block: ChartBlock | HeatmapBlock }) {
  return (
    <Suspense
      fallback={
        <Spin style={{ display: "block", height: block.kind === "HEATMAP" ? HEATMAP_HEIGHT : chartHeight(block) }} />
      }
    >
      <ChartView block={block} />
    </Suspense>
  );
}
