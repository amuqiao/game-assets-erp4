import { ApartmentOutlined } from "@ant-design/icons";
import { Alert, Button, Collapse, Flex, Modal, Select, Skeleton, Tag, Typography } from "antd";
import { lazy, type ReactNode, Suspense, useState } from "react";
import type { JobType } from "../../api/queries/games.ts";
import type { ProductionFlowEdge, ProductionFlowNode } from "./production-flow-types.ts";

const Graph = lazy(() => import("./production-flow-graph.tsx"));

export function GraphButton({
  execution = false,
  children,
}: {
  readonly execution?: boolean;
  readonly children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <Button
        size={execution ? "small" : "middle"}
        icon={<ApartmentOutlined aria-hidden="true" />}
        onClick={() => setOpen(true)}
      >
        {execution ? "查看执行图" : "查看编排"}
      </Button>
      <Modal
        open={open}
        title={execution ? "任务执行" : "任务编排"}
        width={780}
        style={{ top: "5vh" }}
        footer={null}
        destroyOnHidden
        onCancel={close}
      >
        {open ? (
          <Alert.ErrorBoundary title="无法显示任务图" description="关闭后可继续操作。请刷新页面后重试。">
            {children(close)}
          </Alert.ErrorBoundary>
        ) : null}
      </Modal>
    </>
  );
}

export function ProductionFlow({
  nodes,
  caption,
  edges,
}: {
  readonly nodes: readonly ProductionFlowNode[];
  readonly caption: string;
  readonly edges?: readonly ProductionFlowEdge[] | undefined;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const node = nodes.find((n) => n.key === selected);
  return (
    <section aria-label="生产流程图">
      <Typography.Paragraph type="secondary">{caption}</Typography.Paragraph>
      <Suspense fallback={<Skeleton active paragraph={{ rows: 3 }} />}>
        <Graph
          nodes={nodes}
          edges={edges}
          selected={selected}
          onSelect={(key) => setSelected((current) => (current === key ? null : key))}
        />
      </Suspense>
      {node ? (
        <section aria-label="节点详情" style={{ marginTop: 14 }}>
          <Flex vertical gap={6}>
            <Typography.Text strong>{node.title}</Typography.Text>
            {node.details}
          </Flex>
        </section>
      ) : null}
    </section>
  );
}

/** 当前声明的示例与调用范围。示例只提供说明，不提交任务。 */
export function JobOrchestration({ job, types }: { readonly job: JobType; readonly types: readonly JobType[] }) {
  const [path, setPath] = useState<string[]>([job.type]);
  const current = path.length === 1 ? job : types.find((t) => t.type === path.at(-1));
  if (!current) return <Alert type="warning" showIcon title="该子任务已不在当前任务目录中，请重新打开编排。" />;
  return (
    <>
      {path.length > 1 ? (
        <Button type="link" onClick={() => setPath(path.slice(0, -1))}>
          返回上级任务
        </Button>
      ) : null}
      <JobDefinition
        key={current.type}
        job={current}
        types={types}
        path={path}
        onOpen={(type) => setPath([...path, type])}
      />
    </>
  );
}

function JobDefinition({
  job,
  types,
  path,
  onOpen,
}: {
  readonly job: JobType;
  readonly types: readonly JobType[];
  readonly path: readonly string[];
  readonly onOpen: (type: string) => void;
}) {
  const [chosen, setChosen] = useState<string | null>(null);
  const examples = job.examples ?? [];
  const options = [
    ...examples.map((example) => ({ value: `example:${example.title}`, label: example.title })),
    { value: "registered", label: "登记调用关系" },
  ];
  const value = options.some((option) => option.value === chosen)
    ? (chosen as string)
    : (options[0]?.value ?? "registered");
  const example = examples.find((entry) => `example:${entry.title}` === value);
  const diagram = example?.diagram;
  function task(type: string, kind: "JOB" | "CHILD"): ProductionFlowNode {
    const child = kind === "JOB" ? job : types.find((t) => t.type === type);
    return {
      key: `${kind.toLowerCase()}:${type}`,
      title: child?.title ?? type,
      kind,
      paid: child?.paid ?? false,
      details: (
        <>
          {child ? <Typography.Text>{child.description}</Typography.Text> : null}
          <Typography.Text type="secondary">{type}</Typography.Text>
          {kind === "CHILD" &&
          child &&
          (child.steps.length > 0 || child.child_types.length > 0 || (child.examples?.length ?? 0) > 0) &&
          !path.includes(child.type) ? (
            <Button type="link" style={{ alignSelf: "flex-start", padding: 0 }} onClick={() => onOpen(child.type)}>
              展开子任务编排
            </Button>
          ) : null}
        </>
      ),
    };
  }
  const registered: ProductionFlowNode[] = [
    task(job.type, "JOB"),
    ...job.steps.map((step) => ({
      key: `step:${step.key}`,
      title: step.title,
      kind: "STEP" as const,
      details: <Typography.Text code>{step.key}</Typography.Text>,
    })),
    ...[...new Set(job.child_types)].map((type) => task(type, "CHILD")),
  ];
  const refs = diagram ? new Set(diagram.edges.flatMap((edge) => [edge.source, edge.target])) : null;
  const nodes = refs?.size
    ? registered.filter((node) => refs.has(node.key))
    : diagram
      ? [registered[0] as ProductionFlowNode]
      : registered;
  return (
    <Flex vertical gap="small">
      <Flex gap="small" align="center" wrap>
        <Typography.Text strong>{job.title}</Typography.Text>
        <Tag>{diagram ? "示例流程" : "登记调用关系"}</Tag>
        {examples.length > 0 ? (
          <Select
            aria-label="示例场景"
            value={value}
            options={options}
            onChange={(next: string) => setChosen(next)}
            style={{ minWidth: 180, maxWidth: "100%" }}
          />
        ) : null}
      </Flex>
      <ProductionFlow
        key={value}
        nodes={nodes}
        edges={diagram?.edges}
        caption={
          diagram
            ? "此图是 Job 声明中的示例流程，实际执行以生产记录为准。"
            : "连线表示当前任务包含的检查点或可调用的子任务，实际分支与先后由运行时决定。"
        }
      />
      {example ? (
        <Collapse
          size="small"
          items={[
            {
              key: "params",
              label: "示例参数",
              children: (
                <pre style={{ margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                  {JSON.stringify(example.params, null, 2)}
                </pre>
              ),
            },
          ]}
        />
      ) : null}
    </Flex>
  );
}
