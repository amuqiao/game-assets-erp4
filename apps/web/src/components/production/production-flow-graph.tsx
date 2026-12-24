import dagre from "@dagrejs/dagre";
import { Handle, MarkerType, type Node, type NodeProps, Position, ReactFlow } from "@xyflow/react";
import { Button, Typography, theme } from "antd";
import { type CSSProperties, useLayoutEffect, useRef, useState } from "react";
import type { ProductionFlowEdge, ProductionFlowNode } from "./production-flow-types.ts";
import "@xyflow/react/dist/style.css";

type GraphNode = Node<
  {
    item: ProductionFlowNode;
    active: boolean;
    incoming: boolean;
    outgoing: boolean;
    vertical: boolean;
    onSelect: () => void;
  },
  "process"
>;

const labels = { JOB: "当前任务", STEP: "检查点", CHILD: "子任务" };

function ProcessNode({ data }: NodeProps<GraphNode>) {
  const { token } = theme.useToken();
  const { item, active } = data;
  return (
    <>
      {data.incoming ? <Handle type="target" position={data.vertical ? Position.Top : Position.Left} /> : null}
      <Button
        aria-label={item.title}
        aria-pressed={active}
        onClick={data.onSelect}
        style={{
          width: "100%",
          height: "100%",
          padding: "6px 8px",
          whiteSpace: "normal",
          pointerEvents: "auto",
          borderColor: active ? token.colorPrimary : token.colorBorder,
          background: active ? token.colorPrimaryBg : token.colorBgContainer,
          boxShadow: active ? `0 0 0 2px ${token.colorPrimaryBorder}` : "none",
          borderRadius: token.borderRadiusLG,
        }}
      >
        <span style={{ display: "flex", flexDirection: "column", gap: 3, alignItems: "center", minWidth: 0 }}>
          <span style={{ color: item.kind === "STEP" ? token.colorTextSecondary : token.colorPrimary, fontSize: 12 }}>
            {labels[item.kind]}
            {item.paid ? <span style={{ color: token.colorWarningText }}> · 可能付费</span> : null}
          </span>
          <Typography.Text strong style={{ lineHeight: 1.35, overflowWrap: "anywhere" }}>
            {item.title}
          </Typography.Text>
          {item.summary}
        </span>
      </Button>
      {data.outgoing ? <Handle type="source" position={data.vertical ? Position.Bottom : Position.Right} /> : null}
    </>
  );
}
const NODE_TYPES = { process: ProcessNode };

/** 显式关系按合同绘制。未提供关系时只表达当前任务的直属登记项。 */
export default function ProductionFlowGraph({
  nodes,
  edges: declared,
  selected,
  onSelect,
}: {
  readonly nodes: readonly ProductionFlowNode[];
  readonly edges?: readonly ProductionFlowEdge[] | undefined;
  readonly selected: string | null;
  readonly onSelect: (key: string) => void;
}) {
  const { token } = theme.useToken();
  const host = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(0);
  useLayoutEffect(() => {
    const element = host.current;
    if (!element) return;
    const measure = () => setAvailable(element.clientWidth);
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, []);
  const [root, ...children] = nodes;
  if (!root) return null;
  const vertical = declared !== undefined;
  const width = Math.min(226, Math.max(144, Math.floor((available - 88) / 2)));
  const graph = new dagre.graphlib.Graph().setDefaultEdgeLabel(() => ({}));
  graph.setGraph({
    rankdir: vertical ? "TB" : "LR",
    nodesep: 24,
    ranksep: vertical ? 20 : 40,
    marginx: 16,
    marginy: 16,
  });
  for (const node of nodes) {
    const lines = Math.ceil(Array.from(node.title).length / Math.floor((width - 20) / 14));
    const statusRows = node.summary ? Math.ceil((node.statusCount ?? 1) / Math.floor((width - 16) / 100)) : 0;
    const height = (vertical ? 54 : 62) + (lines - 1) * 20 + statusRows * 28;
    graph.setNode(node.key, { width, height });
  }
  const edges = (declared ?? children.map((child) => ({ source: root.key, target: child.key }))).map((edge) => ({
    ...edge,
    id: JSON.stringify([edge.source, edge.target]),
  }));
  for (const edge of edges) graph.setEdge(edge.source, edge.target);
  dagre.layout(graph, { disableOptimalOrderHeuristic: !vertical });
  const bounds = graph.graph();
  const offset = Math.max(0, (available - (bounds.width as number)) / 2);
  const views: GraphNode[] = nodes.map((item) => {
    const p = graph.node(item.key);
    return {
      id: item.key,
      type: "process",
      width: p.width,
      height: p.height,
      position: { x: offset + p.x - p.width / 2, y: p.y - p.height / 2 },
      data: {
        item,
        active: selected === item.key,
        incoming: edges.some((edge) => edge.target === item.key),
        outgoing: edges.some((edge) => edge.source === item.key),
        vertical,
        onSelect: () => onSelect(item.key),
      },
    };
  });
  return (
    <div
      ref={host}
      style={{
        overflow: "auto",
        maxHeight: "min(52vh,560px)",
        background: token.colorFillQuaternary,
        borderRadius: token.borderRadiusLG,
        border: `1px solid ${token.colorBorderSecondary}`,
      }}
    >
      <div style={{ minWidth: bounds.width, height: bounds.height }}>
        <ReactFlow
          nodes={views}
          edges={edges}
          nodeTypes={NODE_TYPES}
          style={
            {
              "--xy-background-color": "transparent",
              "--xy-handle-background-color": token.colorTextTertiary,
              "--xy-handle-border-color": token.colorBgContainer,
            } as CSSProperties
          }
          defaultEdgeOptions={{
            markerEnd: { type: MarkerType.ArrowClosed, color: token.colorTextSecondary },
            style: { stroke: token.colorTextSecondary, strokeWidth: 1.4 },
          }}
          nodesDraggable={false}
          nodesConnectable={false}
          edgesReconnectable={false}
          elementsSelectable={false}
          nodesFocusable={false}
          edgesFocusable={false}
          deleteKeyCode={null}
          panOnDrag={false}
          panOnScroll={false}
          zoomOnScroll={false}
          zoomOnPinch={false}
          zoomOnDoubleClick={false}
          preventScrolling={false}
          autoPanOnNodeFocus={false}
          aria-label="任务流程关系"
        />
      </div>
    </div>
  );
}
