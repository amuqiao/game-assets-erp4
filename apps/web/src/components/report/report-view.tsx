// 平台固定格式的报告（ADR-0023 §2，ADR-0032 §2 白名单）：METRIC 统计数（连续几个并成一行），TABLE 小表，LIST 列表，
// CHART 懒加载的 ECharts 图，IMAGES 缩略图（report-images.tsx），SECTION 一组块（可递归，`collapsed` 默认收起）。
// 顶层不收起的块是「结论」，顶层收起的 SECTION 是「步骤」：件详情（report-accordion.tsx）结论 + 各步一行原地展开；
// `ReportView`（整页）结论 + 各步展开、锚点跳步、可定位到某步，步里再收起的节仍收起。只画游戏给的数据，不带布局。
import type { components } from "@erp4/api-types";
import { Alert, Anchor, Collapse, Flex, Spin, Statistic, Table, Typography, theme } from "antd";
import { lazy, type ReactNode, Suspense, useEffect, useId, useRef, useState } from "react";
import { StatusTag } from "../status-tag.tsx";
import { type ChartBlock, chartHeight } from "./chart-option.ts";
import { ReportAudio } from "./report-audio.tsx";
import { ReportImages } from "./report-images.tsx";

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
export function SectionHeading({ block }: { readonly block: SectionBlock }) {
  return (
    <Flex gap="small" wrap align="baseline">
      <Typography.Text strong>{block.title}</Typography.Text>
      {block.summary === undefined ? null : <Typography.Text type="secondary">{block.summary}</Typography.Text>}
    </Flex>
  );
}

/**
 * A titled group; a `collapsed` one is a Collapse that starts closed and renders its blocks only once opened (GOV.UK
 * 「按需展示」). `open` draws a collapsed one open (a step in the detail).
 */
function Section({ block, open = false }: { readonly block: SectionBlock; readonly open?: boolean }) {
  const { token } = theme.useToken();
  const frame = { borderInlineStart: `2px solid ${token.colorBorderSecondary}`, paddingInlineStart: token.paddingSM };
  if (block.collapsed === true && !open)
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
export function Blocks({ blocks }: { readonly blocks: readonly ReportBlock[] }) {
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
        // 占位与图同高：图晚到时不把后面的内容（和已定位的步）往下推。
        <Suspense key={key} fallback={<Spin style={{ display: "block", height: chartHeight(block) }} />}>
          <ChartView block={block} />
        </Suspense>,
      );
    else if (block.kind === "IMAGES") out.push(<ReportImages key={key} block={block} />);
    else if (block.kind === "AUDIO") out.push(<ReportAudio key={key} block={block} />);
    else out.push(<Section key={key} block={block} />);
  }
  flush();
  return (
    <Flex vertical gap="middle">
      {out}
    </Flex>
  );
}

type ReportDocument = components["schemas"]["ReportDocument"];

const isStep = (block: ReportBlock): block is SectionBlock => block.kind === "SECTION" && block.collapsed === true;

/** 顶层块分成结论（不收起的块，按原顺序）与步骤（收起的 SECTION，按原顺序，从 1 数）。 */
export function reportParts(document: ReportDocument): {
  readonly head: readonly ReportBlock[];
  readonly steps: readonly SectionBlock[];
} {
  return { head: document.blocks.filter((block) => !isStep(block)), steps: document.blocks.filter(isStep) };
}

export const empty = <Typography.Text type="secondary">报告是空的</Typography.Text>;

/** 吸顶锚点条的高度：定位到某一步时让出它，步骤标题不被盖住。 */
const ANCHOR_BAR = 56;

/** 第一个可滚动的祖先（抽屉主体），没有就是窗口：锚点导航跟着它滚。 */
function scrollParent(element: HTMLElement | null): HTMLElement | Window {
  for (let node = element?.parentElement ?? null; node !== null; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if (overflowY === "auto" || overflowY === "scroll") return node;
  }
  return window;
}

/** 详情：结论 + 各步展开；顶部锚点跳到各步；`focus`（从 1 数）给出时一打开就定位到那一步。 */
export function ReportView({ document, focus }: { readonly document: ReportDocument; readonly focus?: number }) {
  const { token } = theme.useToken();
  const { head, steps } = reportParts(document);
  const prefix = `report-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const box = useRef<HTMLDivElement>(null);
  const [stick, setStick] = useState(0);
  const idOf = (n: number) => `${prefix}-step-${n}`;
  const link = (n: number, title: string) => ({ key: idOf(n), href: `#${idOf(n)}`, title });
  // biome-ignore lint/correctness/useExhaustiveDependencies: 只在打开时定位一次
  useEffect(() => {
    // 滚动容器（抽屉主体）有上内边距时吸在可视区最上沿，不让内容从条上方露出。
    const parent = scrollParent(box.current);
    if (parent instanceof HTMLElement) setStick(-Number.parseFloat(getComputedStyle(parent).paddingTop));
    if (focus !== undefined) window.document.getElementById(idOf(focus))?.scrollIntoView?.({ block: "start" });
  }, []);
  if (document.blocks.length === 0) return empty;
  // 定位到不存在的步是坏链接：直接说明，不夹到边界（ADR-0034 §4）。
  if (focus !== undefined && focus > steps.length)
    return <Alert type="error" showIcon title={`报告没有第 ${focus} 步（共 ${steps.length} 步）`} />;
  return (
    <Flex ref={box} vertical gap="middle">
      {steps.length < 2 ? null : (
        // 锚点条吸顶：横向 Anchor 会把高亮项滚回可见处，不吸顶时每次滚动都被拉回锚点条。
        <div style={{ position: "sticky", top: stick, zIndex: 1, background: token.colorBgContainer }}>
          <Anchor
            direction="horizontal"
            affix={false}
            targetOffset={ANCHOR_BAR}
            getContainer={() => scrollParent(box.current)}
            // 只滚动、不改网址的 hash（网址由路由管）。
            onClick={(event) => event.preventDefault()}
            items={steps.map((step, index) => link(index + 1, step.title))}
          />
        </div>
      )}
      {head.length === 0 ? null : <Blocks blocks={head} />}
      {steps.map((step, index) => (
        <div key={idOf(index + 1)} id={idOf(index + 1)} style={{ scrollMarginTop: ANCHOR_BAR }}>
          <Section block={step} open />
        </div>
      ))}
    </Flex>
  );
}
