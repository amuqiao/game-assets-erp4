// 件详情里的报告（ADR-0023 §2、ADR-0034 §8）：结论常显，各步一行（标题 + 一句结果），右侧角标原地展开，可同时开几步；
// 右上「全部展开 / 收起」与调用方给的额外按钮（如整页）。原地展开不换层，读的位置不丢（GitHub Actions 步骤、
// Lighthouse 审计项同一做法）。步里再收起的节仍收起；步骤内容展开时才渲染（图按需下载）。
import { DownOutlined } from "@ant-design/icons";
import { Button, Collapse, Flex, Typography } from "antd";
import { type ReactNode, useState } from "react";
import { Blocks, empty, reportParts, SectionHeading } from "./report-view.tsx";

type ReportDocument = Parameters<typeof reportParts>[0];

export function ReportAccordion({
  document,
  extra,
}: {
  readonly document: ReportDocument;
  /** 工具条右侧的额外操作（如「整页」）。 */
  readonly extra?: ReactNode;
}) {
  const { head, steps } = reportParts(document);
  const [open, setOpen] = useState<readonly string[]>([]);
  if (document.blocks.length === 0) return empty;
  const keys = steps.map((_, index) => String(index + 1));
  const all = steps.length > 0 && open.length === steps.length;
  return (
    <Flex vertical gap="middle">
      {head.length === 0 ? null : <Blocks blocks={head} />}
      {steps.length === 0 && extra === undefined ? null : (
        <Flex justify="space-between" align="center" gap="small">
          <Typography.Text type="secondary">
            {steps.length === 0 ? null : `出关链路 ${steps.length} 步`}
          </Typography.Text>
          <Flex gap="small">
            {steps.length === 0 ? null : (
              <Button size="small" onClick={() => setOpen(all ? [] : keys)}>
                {all ? "全部收起" : "全部展开"}
              </Button>
            )}
            {extra}
          </Flex>
        </Flex>
      )}
      {steps.length === 0 ? null : (
        <Collapse
          size="small"
          activeKey={[...open]}
          onChange={(next) => setOpen(typeof next === "string" ? [next] : next)}
          expandIconPlacement="end"
          expandIcon={({ isActive }) => (
            <Typography.Link>
              {isActive ? "收起" : "展开"} <DownOutlined rotate={isActive ? 180 : 0} />
            </Typography.Link>
          )}
          items={steps.map((step, index) => ({
            key: keys[index] ?? String(index + 1),
            label: <SectionHeading block={step} />,
            children: <Blocks blocks={step.blocks} />,
          }))}
        />
      )}
    </Flex>
  );
}
