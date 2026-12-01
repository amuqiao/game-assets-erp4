// A report in the platform's fixed format (ADR-0023 §2, white-listed in ADR-0032 §2): `ReportDocument` blocks drawn
// by fixed components — METRIC as a statistic (consecutive metrics share a row), TABLE as a small table, LIST as a
// bulleted list, SECTION as a titled group of blocks (recursive). The game's data only; no layout comes with it.
import type { components } from "@erp4/api-types";
import { Flex, Statistic, Table, Typography, theme } from "antd";
import type { ReactNode } from "react";
import { StatusTag } from "../status-tag.tsx";

type ReportBlock = components["schemas"]["ReportBlock"];
type Metric = Extract<ReportBlock, { kind: "METRIC" }>;
type TableBlock = Extract<ReportBlock, { kind: "TABLE" }>;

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
      <Table<Record<string, unknown>>
        size="small"
        pagination={false}
        rowKey={(row) => String(block.rows.indexOf(row))}
        dataSource={block.rows}
        columns={block.columns.map((column) => ({
          key: column.key,
          title: column.label,
          render: (_: unknown, row: Record<string, unknown>) => tableCell(column, row[column.key]),
        }))}
      />
    </Flex>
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
    else
      out.push(
        <section
          key={key}
          aria-label={block.title}
          style={{ borderInlineStart: `2px solid ${token.colorBorderSecondary}`, paddingInlineStart: token.paddingSM }}
        >
          <Typography.Text strong style={{ display: "block", marginBottom: token.marginXS }}>
            {block.title}
          </Typography.Text>
          <Blocks blocks={block.blocks} />
        </section>,
      );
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
