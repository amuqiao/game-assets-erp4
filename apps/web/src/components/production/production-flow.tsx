import { ApartmentOutlined } from "@ant-design/icons";
import { Alert, Button, Collapse, Flex, Modal, Segmented, Select, Skeleton, Tabs, Tag, Typography } from "antd";
import { lazy, type ReactNode, Suspense, useState } from "react";
import type { JobType, Product } from "../../api/queries/games.ts";
import { CopyJobInfo, JobTypeKey, StepKey } from "./job-reference.tsx";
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
interface DefinitionProps {
  readonly gameId: string;
  readonly products: readonly Product[];
  readonly job: JobType;
  readonly types: readonly JobType[];
}
export function JobOrchestration({ job, types, gameId, products }: DefinitionProps) {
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
        gameId={gameId}
        products={products}
        job={current}
        types={types}
        path={path}
        onOpen={(type) => setPath([...path, type])}
      />
    </>
  );
}

function JobDefinition({
  gameId,
  products,
  job,
  types,
  path,
  onOpen,
}: DefinitionProps & {
  readonly path: readonly string[];
  readonly onOpen: (type: string) => void;
}) {
  const [mode, setMode] = useState("examples");
  const [chosen, setChosen] = useState<string | null>(null);
  const examples = job.examples ?? [];
  const showExample = mode === "examples" && examples.length > 0;
  const selected = examples.find((entry) => entry.title === chosen) ?? examples[0];
  const example = showExample ? selected : undefined;
  const diagram = example?.diagram;
  const options = examples.map((entry) => ({ value: entry.title, label: entry.title }));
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
          <JobTypeKey type={type} />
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
      details: <StepKey name={step.key} />,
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
        <JobTypeKey type={job.type} />
        {examples.length === 0 ? <Tag>登记调用关系</Tag> : null}
        <CopyJobInfo gameId={gameId} products={products} definition={job} example={example?.title} />
      </Flex>
      {examples.length > 0 ? (
        <Tabs
          aria-label="编排视图"
          activeKey={mode}
          onChange={setMode}
          items={[
            { key: "examples", label: "示例流程" },
            { key: "registered", label: "登记调用关系" },
          ]}
          style={{ marginBottom: -12 }}
        />
      ) : null}
      {example ? (
        <Flex gap="small" align="center" wrap>
          <Typography.Text type="secondary">示例场景</Typography.Text>
          {examples.length === 1 ? (
            <Typography.Text style={{ overflowWrap: "anywhere" }}>{example.title}</Typography.Text>
          ) : examples.length <= 3 ? (
            <Segmented
              aria-label="示例场景"
              value={example.title}
              options={options}
              onChange={setChosen}
              styles={{
                root: { maxWidth: "100%", minWidth: 0 },
                item: { minWidth: 0 },
                label: { whiteSpace: "normal", overflowWrap: "anywhere", lineHeight: 1.5, paddingBlock: 4 },
              }}
            />
          ) : (
            <Select
              aria-label="示例场景"
              value={example.title}
              options={options}
              onChange={setChosen}
              style={{ minWidth: 180, maxWidth: "100%" }}
            />
          )}
        </Flex>
      ) : null}
      <ProductionFlow
        key={example ? `example:${example.title}` : "registered"}
        nodes={nodes}
        edges={diagram?.edges}
        caption={
          diagram
            ? "示例独立于当前表单。实际执行请查看生产记录。"
            : example
              ? "此示例只提供参数，图中展示登记调用关系。实际分支与先后由运行时决定。"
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
