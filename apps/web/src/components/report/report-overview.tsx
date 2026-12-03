// 报告概览（ADR-0023 §2、ADR-0034 §8）：结论 + 圆点步骤条（antd `Steps` `progressDot`，每节标题与 summary，点一节回调；标题自带序号如「① 准入」，不再叠数字）+「查看完整报告」。
// 详情见 report-view.tsx 的 `ReportView`；两层都由 `reportParts` 从顶层块推出。
import { Button, Flex, Steps, Typography, theme } from "antd";
import { Blocks, empty, reportParts } from "./report-view.tsx";

type ReportDocument = Parameters<typeof reportParts>[0];

/** 概览：结论 + 步骤条；点一步 `onStep(n)`（n 从 1 数），「查看完整报告」`onAll()`。没有步骤时就是全文。 */
export function ReportOverview({
  document,
  onStep,
  onAll,
}: {
  readonly document: ReportDocument;
  readonly onStep: (step: number) => void;
  readonly onAll: () => void;
}) {
  const { token } = theme.useToken();
  const { head, steps } = reportParts(document);
  if (document.blocks.length === 0) return empty;
  return (
    <Flex vertical gap="middle">
      {head.length === 0 ? null : <Blocks blocks={head} />}
      {steps.length === 0 ? null : (
        <Flex vertical gap={token.marginXS}>
          <Typography.Text type="secondary">点一项看详情</Typography.Text>
          <Steps
            direction="vertical"
            size="small"
            progressDot
            current={-1}
            onChange={(index) => onStep(index + 1)}
            items={steps.map((step) => ({
              title: step.title,
              status: "finish" as const,
              ...(step.summary === undefined ? {} : { description: step.summary }),
            }))}
          />
          <Button type="link" style={{ alignSelf: "flex-start", padding: 0 }} onClick={onAll}>
            查看完整报告
          </Button>
        </Flex>
      )}
    </Flex>
  );
}
