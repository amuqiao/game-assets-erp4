// A report in the platform's fixed format (ADR-0023 §2, white-listed in ADR-0032 §2): `ReportDocument` blocks drawn
// by fixed components — METRIC as a statistic (consecutive metrics share a row), TABLE as a small table, LIST as a
// bulleted list, CHART as a lazily loaded ECharts figure, SECTION as a titled group of blocks (recursive; `collapsed`
// ones start closed and open on a click of the title; `summary` follows the title even when closed, so a run of
// closed sections reads as the report's outline). The game's data only; no layout comes with it.
import type { components } from "@erp4/api-types";
import { Alert, Collapse, Flex, Spin, Statistic, Table, Typography, theme } from "antd";
import { lazy, type ReactNode, Suspense } from "react";
import { StatusTag } from "../status-tag.tsx";
import type { ChartBlock } from "./chart-option.ts";

type ReportBlock = components["schemas"]["ReportBlock"];
type Metric = Extract<ReportBlock, { kind: "METRIC" }>;
type TableBlock = Extract<ReportBlock, { kind: "TABLE" }>;
type SectionBlock = Extract<ReportBlock, { kind: "SECTION" }>;

/** 图表库只在报告里有图时才下载；下载失败显式显示错误与 `summary`（不留空白）。 */
const ChartView = lazy(() =>
  import("./chart-view.tsx").catch((error: unknown) => ({
    default: ({ block }: { readonly block: ChartBlock }) => (
      <Alert
        type="error"
        showIcon
        title={`图表加载失败：${error instanceof Error ? error.message : String(error)}`}
        description={block.summary}
      />
    ),
  })),
);

/** A table cell's value as text: scalars as they are, anything else as compact JSON. */
const cellText = (value: unknown): string =>
  value === null || value === undefined ? "—" : typeof value === "object" ? JSON.stringify(value) : String(value);

function tableCell(column: TableBlock["columns"][number], value: unknown): ReactNode {
  if ("format" in column && column.format === "TAG" && typeof value === "string" && Array.isArray(column.tags)) {
    const index = column.tags.indexOf(value);
    if (index >= 0) return <StatusTag tone={{ kind: "enum", index }}>{value}</StatusTag>;
  }
  return cellText(value);
}

function MetricRow({ metrics }: { readonly metrics: readonly Metric[] }) {
  return (
    <Flex gap="large" wrap>
      {metrics.map((metric, index) => (
        <Statistic
          // biome-ignore lint/suspicious/noArrayIndexKey: metrics are a fixed list from one report; labels may repeat
          key={index}
          title={metric.label}
          value={metric.value}
          {...(metric.unit === undefined ? {} : { suffix: metric.unit })}
        />
      ))}
    </Flex>
  );
}

function TableView({ block }: { readonly block: TableBlock }) {
  return (
    <Flex vertical gap={4}>
      {block.title === undefined ? null : <Typography.Text strong>{block.title}</Typography.Text>}
      {/* 表头不折行、表宽不够时横向滚动（antd `scroll.x`），列多时不把表头挤成竖排；单元格仍可折行。 */}
      <Table<Record<string, unknown>>
        size="small"
        pagination={false}
        scroll={{ x: true }}
        rowKey={(row) => String(block.rows.indexOf(row))}
        dataSource={block.rows}
        columns={block.columns.map((column) => ({
          key: column.key,
          title: column.label,
          onHeaderCell: () => ({ style: { whiteSpace: "nowrap" } }),
          render: (_: unknown, row: Record<string, unknown>) => tableCell(column, row[column.key]),
        }))}
      />
    </Flex>
  );
}

/** 节标题：标题加粗，`summary` 以次要色跟在后面（收起时也看得到这一行结果）。 */
function SectionHeading({ block }: { readonly block: SectionBlock }) {
  return (
    <Flex gap="small" wrap align="baseline">
      <Typography.Text strong>{block.title}</Typography.Text>
      {block.summary === undefined ? null : <Typography.Text type="secondary">{block.summary}</Typography.Text>}
    </Flex>
  );
}

/** A titled group; a `collapsed` one is a Collapse that starts closed and renders its blocks only once opened (GOV.UK「按需展示」). */
function Section({ block }: { readonly block: SectionBlock }) {
  const { token } = theme.useToken();
  const frame = { borderInlineStart: `2px solid ${token.colorBorderSecondary}`, paddingInlineStart: token.paddingSM };
  if (block.collapsed === true)
    return (
      <Collapse
        ghost
        size="small"
        style={frame}
        items={[
          {
            key: "section",
            label: <SectionHeading block={block} />,
            children: <Blocks blocks={block.blocks} />,
          },
        ]}
      />
    );
  return (
    <section aria-label={block.title} style={frame}>
      <div style={{ marginBottom: token.marginXS }}>
        <SectionHeading block={block} />
      </div>
      <Blocks blocks={block.blocks} />
    </section>
  );
}

/** Blocks in order; runs of METRIC blocks are grouped into one row. */
function Blocks({ blocks }: { readonly blocks: readonly ReportBlock[] }) {
  const { token } = theme.useToken();
  const out: ReactNode[] = [];
  let metrics: Metric[] = [];
  const flush = () => {
    if (metrics.length > 0) out.push(<MetricRow key={`m${out.length}`} metrics={metrics} />);
    metrics = [];
  };
  for (const block of blocks) {
    if (block.kind === "METRIC") {
      metrics.push(block);
      continue;
    }
    flush();
    const key = `b${out.length}`;
    if (block.kind === "TABLE") out.push(<TableView key={key} block={block} />);
    else if (block.kind === "LIST")
      out.push(
        <Flex key={key} vertical gap={4}>
          {block.title === undefined ? null : <Typography.Text strong>{block.title}</Typography.Text>}
          <ul style={{ margin: 0, paddingInlineStart: token.paddingLG }}>
            {block.entries.map((entry, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: entries are plain strings that may repeat
              <li key={index}>{entry}</li>
            ))}
          </ul>
        </Flex>,
      );
    else if (block.kind === "CHART")
      out.push(
        <Suspense key={key} fallback={<Spin />}>
          <ChartView block={block} />
        </Suspense>,
      );
    else out.push(<Section key={key} block={block} />);
  }
  flush();
  return (
    <Flex vertical gap="middle">
      {out}
    </Flex>
  );
}

export function ReportView({ document }: { readonly document: components["schemas"]["ReportDocument"] }) {
  if (document.blocks.length === 0) return <Typography.Text type="secondary">报告是空的</Typography.Text>;
  return <Blocks blocks={document.blocks} />;
}
