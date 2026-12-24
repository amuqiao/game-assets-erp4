import { Button, Collapse, Flex, Modal, Skeleton, Steps, Typography } from "antd";
import { lazy, Suspense, useState } from "react";

import type { FlowEvidence, ProductionFlowNode } from "./production-flow-types.ts";

const Graph = lazy(() => import("./production-flow-graph.tsx"));

/** 计划与执行共用冻结节点。证据由调用者读取，图只表达已声明的依赖。 */
export function ProductionFlow({
  flow,
  evidence,
}: {
  readonly flow: readonly ProductionFlowNode[];
  readonly evidence?: ReadonlyMap<string, FlowEvidence>;
}) {
  const [graphOpen, setGraphOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string[]>([]);
  const branches = flow.some(
    (node, i) => node.after.length > 1 || (i > 0 && !node.after.includes(flow[i - 1]?.key ?? "")),
  );
  const selectedNode = flow.find((node) => node.key === selected);
  const titleOf = (key: string) => flow.find((node) => node.key === key)?.title ?? key;
  const details = (node: ProductionFlowNode) => {
    const recorded = evidence?.get(node.key)?.details;
    return (
      <Flex vertical gap="small">
        {node.note ? <Typography.Paragraph style={{ margin: 0 }}>{node.note}</Typography.Paragraph> : null}
        {node.after.length ? (
          <Typography.Text type="secondary">依赖 {node.after.map(titleOf).join("、")}</Typography.Text>
        ) : null}
        {evidence ? (typeof recorded === "function" ? recorded(() => setGraphOpen(false)) : recorded) : null}
      </Flex>
    );
  };
  return (
    <section aria-label={evidence ? "生产流程" : "流程计划"}>
      <Flex align="center" justify="space-between" gap="small" style={{ marginBottom: 8 }}>
        {evidence ? <Typography.Text type="secondary">按受理时记录的流程核对执行</Typography.Text> : null}
        {branches ? (
          <Button size="small" onClick={() => setGraphOpen(true)}>
            查看流程图
          </Button>
        ) : null}
      </Flex>
      {!evidence && !branches ? (
        <Steps
          orientation="vertical"
          size="small"
          current={-1}
          items={flow.map((node) => ({
            key: node.key,
            title: (
              <Flex gap="small">
                <span>{node.title}</span>
                {node.paid ? <Typography.Text type="warning">可能付费</Typography.Text> : null}
              </Flex>
            ),
            content: details(node),
          }))}
        />
      ) : (
        <Collapse
          size="small"
          activeKey={expanded}
          onChange={(keys) => setExpanded(typeof keys === "string" ? [keys] : keys)}
          items={flow.map((node) => ({
            key: node.key,
            label: (
              <Flex gap="small" align="center" wrap>
                <Typography.Text strong>{node.title}</Typography.Text>
                {node.paid ? <Typography.Text type="warning">可能付费</Typography.Text> : null}
                {evidence?.get(node.key)?.summary}
              </Flex>
            ),
            children: details(node),
          }))}
        />
      )}
      <Modal
        title="生产流程图"
        open={graphOpen}
        onCancel={() => setGraphOpen(false)}
        footer={null}
        width={1100}
        destroyOnHidden
      >
        {graphOpen ? (
          <Suspense fallback={<Skeleton active paragraph={{ rows: 5 }} />}>
            <Graph flow={flow} evidence={evidence} onSelect={setSelected} />
          </Suspense>
        ) : null}
        <Typography.Paragraph type="secondary" style={{ marginTop: 12 }}>
          {evidence ? "选择节点查看工序说明与执行证据" : "选择节点查看工序说明。实际执行以任务记录为准。"}
        </Typography.Paragraph>
        {selectedNode ? (
          <section aria-label="节点详情">
            <Typography.Title level={5}>{selectedNode.title}</Typography.Title>
            {evidence?.get(selectedNode.key)?.summary}
            {details(selectedNode)}
          </section>
        ) : null}
      </Modal>
    </section>
  );
}
