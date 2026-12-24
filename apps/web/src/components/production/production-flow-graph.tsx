import dagre from "@dagrejs/dagre";
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  type Node,
  type NodeProps,
  Position,
  ReactFlow,
} from "@xyflow/react";
import { Button, Typography, theme } from "antd";
import { type CSSProperties, type ReactNode, useMemo } from "react";
import type { FlowEvidence, ProductionFlowNode } from "./production-flow-types.ts";
import "@xyflow/react/dist/style.css";

const WIDTH = 240;
const nodeHeight = (recorded: boolean) => (recorded ? 128 : 86);
const FIT = { padding: 20, maxZoom: 1.1 };
type GraphNode = Node<
  {
    title: string;
    paid: boolean | undefined;
    summary: ReactNode;
    onSelect: () => void;
    hasIn: boolean;
    hasOut: boolean;
  },
  "process"
>;

function ProcessNode({ data }: NodeProps<GraphNode>) {
  const { token } = theme.useToken();
  return (
    <div
      style={{
        width: WIDTH,
        height: nodeHeight(Boolean(data.summary)),
        boxSizing: "border-box",
        border: `1px solid ${token.colorBorder}`,
        borderRadius: token.borderRadiusLG,
        background: token.colorBgContainer,
      }}
    >
      {data.hasIn ? <Handle type="target" position={Position.Top} /> : null}
      <Button
        className="nodrag nopan"
        type="text"
        onClick={data.onSelect}
        style={{
          width: "100%",
          boxSizing: "border-box",
          height: "100%",
          padding: 12,
          whiteSpace: "normal",
        }}
      >
        <span style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <Typography.Text strong>{String(data.title)}</Typography.Text>
          {data.summary as ReactNode}
          <Typography.Text type="secondary">{data.paid ? "可能付费" : "选择查看详情"}</Typography.Text>
        </span>
      </Button>
      {data.hasOut ? <Handle type="source" position={Position.Bottom} /> : null}
    </div>
  );
}
const NODE_TYPES = { process: ProcessNode };

export default function ProductionFlowGraph({
  flow,
  evidence,
  onSelect,
}: {
  readonly flow: readonly ProductionFlowNode[];
  readonly evidence: ReadonlyMap<string, FlowEvidence> | undefined;
  readonly onSelect: (key: string) => void;
}) {
  const { token } = theme.useToken();
  const { nodes, edges } = useMemo(() => {
    const height = nodeHeight(Boolean(evidence));
    const graph = new dagre.graphlib.Graph().setDefaultEdgeLabel(() => ({}));
    graph.setGraph({ rankdir: "TB", nodesep: 32, ranksep: 42 });
    for (const node of flow) graph.setNode(node.key, { width: WIDTH, height });
    const edges = flow.flatMap((node) =>
      node.after.map((source) => ({ id: JSON.stringify([source, node.key]), source, target: node.key })),
    );
    for (const edge of edges) graph.setEdge(edge.source, edge.target);
    dagre.layout(graph);
    return {
      edges,
      nodes: flow.map((node) => {
        const position = graph.node(node.key);
        return {
          id: node.key,
          type: "process",
          position: { x: position.x - WIDTH / 2, y: position.y - height / 2 },
          data: {
            title: node.title,
            paid: node.paid,
            summary: evidence?.get(node.key)?.summary,
            hasIn: node.after.length > 0,
            hasOut: flow.some((other) => other.after.includes(node.key)),
            onSelect: () => onSelect(node.key),
          },
          ariaLabel: node.title,
        };
      }),
    };
  }, [flow, evidence, onSelect]);
  return (
    <div style={{ height: "min(55vh, 560px)", minHeight: 280, background: token.colorBgLayout }}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        style={
          {
            "--xy-background-color": token.colorBgLayout,
            "--xy-controls-button-background-color": token.colorBgContainer,
            "--xy-controls-button-background-color-hover": token.colorFillSecondary,
            "--xy-controls-button-color": token.colorText,
            "--xy-controls-button-border-color": token.colorBorder,
            "--xy-handle-background-color": token.colorTextSecondary,
            "--xy-handle-border-color": token.colorBgContainer,
          } as CSSProperties
        }
        defaultEdgeOptions={{
          markerEnd: { type: MarkerType.ArrowClosed, color: token.colorTextSecondary },
          style: { stroke: token.colorTextSecondary },
        }}
        nodesDraggable={false}
        nodesConnectable={false}
        edgesReconnectable={false}
        fitView
        fitViewOptions={FIT}
        ariaLabelConfig={{
          "controls.ariaLabel": "视图控制",
          "controls.zoomIn.ariaLabel": "放大",
          "controls.zoomOut.ariaLabel": "缩小",
          "controls.fitView.ariaLabel": "适应画布",
        }}
        minZoom={0.2}
        nodesFocusable={false}
        aria-label="生产依赖图"
      >
        <Background />
        <Controls fitViewOptions={FIT} showInteractive={false} />
      </ReactFlow>
    </div>
  );
}
