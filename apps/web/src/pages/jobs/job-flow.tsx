import { Alert, Button, Flex, Select, Skeleton, Table, Typography } from "antd";
import { useState } from "react";
import { errorTitle } from "../../api/client.ts";
import type { JobType } from "../../api/queries/games.ts";
import { isUnfinished, type Job, type JobAttempt, useJobAttempts, useJobTree } from "../../api/queries/jobs.ts";
import type { OpenRef } from "../../components/detail-drawer.tsx";
import { JobTypeKey, StepKey } from "../../components/production/job-reference.tsx";
import { GraphButton, ProductionFlow } from "../../components/production/production-flow.tsx";
import type { ProductionFlowNode } from "../../components/production/production-flow-types.ts";
import { DictTag, StatusTag } from "../../components/status-tag.tsx";
import { JOB_STATE, STEP_STATE } from "../../dicts/index.ts";
import { formatElapsed, shortCode } from "../../lib/format.ts";
import { jobTypeTitle } from "./parts.tsx";

/** 子任务按当前状态汇总，不将跨尝试复用的任务算作某次父尝试的执行。 */
function ChildEvidence({
  records,
  open,
  from,
}: {
  readonly records: readonly Job[];
  readonly open: OpenRef;
  readonly from: string;
}) {
  return (
    <Table<Job>
      size="small"
      rowKey="id"
      dataSource={[...records]}
      pagination={records.length > 10 ? { pageSize: 10, showSizeChanger: false } : false}
      columns={[
        {
          title: "子任务",
          key: "job",
          render: (_, child) => (
            <Flex vertical align="flex-start">
              <Button
                type="link"
                size="small"
                style={{ padding: 0, height: "auto", whiteSpace: "normal" }}
                aria-label={`${child.call_key ?? shortCode(child.id)} · ${child.type}`}
                onClick={() => open(`job:${child.id}`, from)}
              >
                {child.call_key ?? shortCode(child.id)}
              </Button>
              <JobTypeKey type={child.type} />
            </Flex>
          ),
        },
        { title: "状态", key: "state", render: (_, child) => <DictTag dict={JOB_STATE} value={child.state} /> },
        {
          title: "耗时",
          key: "elapsed",
          render: (_, child) => formatElapsed(child.started_at, child.finished_at) ?? "—",
        },
        { title: "产出", key: "outputs", render: (_, child) => `${child.outputs.count} 件` },
      ]}
    />
  );
}

interface Props {
  readonly gameId: string;
  readonly job: Job;
  readonly types: readonly JobType[] | undefined;
  readonly open: OpenRef;
  readonly from: string;
}

export function JobProductionFlow(props: Props) {
  return (
    <GraphButton execution>
      {(close) => (
        <Execution
          {...props}
          open={(ref, from) => {
            close();
            props.open(ref, from);
          }}
        />
      )}
    </GraphButton>
  );
}

/** 只读实际执行。类型目录只作名称查询，不能为历史任务补出未发生的步骤或分支。 */
function Execution({ gameId, job, types, open, from }: Props) {
  const attempts = useJobAttempts(gameId, job);
  const hasChildren = job.child_count > 0;
  const tree = useJobTree(gameId, job.root_job_id, hasChildren, isUnfinished(job));
  const [chosen, setChosen] = useState<number | null>(null);
  if (attempts.isError) return <Alert type="error" showIcon title={errorTitle(attempts.error)} />;
  if (hasChildren && tree.isError) return <Alert type="error" showIcon title={errorTitle(tree.error)} />;
  if (attempts.isPending || (hasChildren && tree.isPending)) return <Skeleton active />;
  const selected = attempts.data.items.find((a) => a.attempt === (chosen ?? job.attempt));
  const children = tree.data?.items.filter((c) => c.parent_job_id === job.id) ?? [];
  const nodes: ProductionFlowNode[] = [];
  const labels = types?.find((t) => t.type === job.type)?.steps;
  const graph = selected && executionGroups(selected.topology, children);
  if (graph && selected) {
    for (const node of graph.nodes) {
      if ("step_index" in node) {
        const step = selected.steps[node.step_index];
        if (!step) return <Alert type="error" title="执行关系引用了不存在的步骤" />;
        const label = labels?.find((entry) => entry.key === step.name)?.title;
        nodes.push({
          key: node.id,
          title: step.system_title ?? (label ? `${label} · ${step.name}` : step.name),
          kind: "STEP",
          summary: <DictTag dict={STEP_STATE} value={step.state} />,
          details: (
            <>
              <Typography.Text>
                第 {selected.attempt} 次尝试 · <StepKey name={step.name} /> ·{" "}
                {formatElapsed(step.started_at, step.finished_at) ?? "尚无完整耗时"}
              </Typography.Text>
              {step.error ? (
                <Typography.Text type="danger">
                  {step.error.code} {step.error.detail}
                </Typography.Text>
              ) : null}
            </>
          ),
        });
        continue;
      }
      const records = [...node.records.values()];
      const first = records[0];
      const states = [...new Set(records.map((child) => child.state))];
      nodes.push({
        key: node.id,
        title: first ? jobTypeTitle(types, first.type) : node.call_key,
        kind: "CHILD",
        statusCount: states.length,
        summary: first ? (
          <span style={{ display: "flex", gap: 4, flexWrap: "wrap", justifyContent: "center" }}>
            {states.map((state) => (
              <StatusTag key={state} tone={JOB_STATE[state].tone}>
                {JOB_STATE[state].title} {records.filter((child) => child.state === state).length}
              </StatusTag>
            ))}
          </span>
        ) : (
          <Typography.Text type="secondary">暂无状态</Typography.Text>
        ),
        details: first ? (
          <ChildEvidence records={records} open={open} from={from} />
        ) : (
          <Typography.Text>暂无对应子任务记录</Typography.Text>
        ),
      });
    }
  }
  if (!nodes.length) {
    nodes.push({
      key: job.id,
      title: from,
      kind: "JOB",
      summary: <DictTag dict={JOB_STATE} value={selected?.state ?? job.state} />,
      details: (
        <Typography.Text>
          {selected
            ? `第 ${selected.attempt} 次尝试 · ${formatElapsed(selected.started_at, selected.finished_at) ?? "尚无完整耗时"}`
            : `整个任务 · ${formatElapsed(job.started_at, job.finished_at) ?? "尚无完整耗时"} · 产出 ${job.outputs.count} 件`}
        </Typography.Text>
      ),
    });
  }
  return (
    <Flex vertical gap="small">
      {attempts.data.items.length > 1 ? (
        <Select
          aria-label="步骤所属尝试"
          value={selected?.attempt ?? job.attempt}
          onChange={setChosen}
          options={attempts.data.items.map((a) => ({ value: a.attempt, label: `第 ${a.attempt} 次` }))}
        />
      ) : null}
      <ProductionFlow
        key={selected?.attempt ?? "unstarted"}
        nodes={nodes}
        edges={graph?.edges ?? []}
        caption={
          hasChildren
            ? "按本次尝试的调用与等待记录展示，子任务显示当前状态。完整步骤见「过程」。"
            : "点击节点查看执行记录。完整步骤见「过程」。"
        }
      />
    </Flex>
  );
}

// 只折叠同类型且直接上下游完全一致的并列调用，避免把不同批次或串行调用合到一起。
function executionGroups(topology: JobAttempt["topology"], children: readonly Job[]) {
  const byCall = new Map(children.map((item) => [item.call_key, item]));
  const incoming = new Map<string, string[]>();
  const outgoing = new Map<string, string[]>();
  for (const { source, target } of topology.edges) {
    if (!incoming.has(target)) incoming.set(target, []);
    if (!outgoing.has(source)) outgoing.set(source, []);
    incoming.get(target)?.push(source);
    outgoing.get(source)?.push(target);
  }
  type Group = { id: string; call_key: string; records: Map<string, Job> };
  const nodes: (Group | { id: string; step_index: number })[] = [];
  const aliases = new Map<string, string>();
  const groups = new Map<string, Group>();
  for (const node of topology.nodes) {
    if ("step_index" in node) {
      nodes.push(node);
      continue;
    }
    const child = byCall.get(node.call_key);
    if (!child) {
      nodes.push({ ...node, records: new Map() });
      continue;
    }
    const key = JSON.stringify([child.type, incoming.get(node.id)?.sort(), outgoing.get(node.id)?.sort()]);
    const group = groups.get(key);
    if (group) {
      group.records.set(child.id, child);
      aliases.set(node.id, group.id);
    } else {
      const entry = { ...node, records: new Map([[child.id, child]]) };
      groups.set(key, entry);
      nodes.push(entry);
    }
  }
  const edges = new Map<string, { source: string; target: string }>();
  for (const edge of topology.edges) {
    const source = aliases.get(edge.source) ?? edge.source;
    const target = aliases.get(edge.target) ?? edge.target;
    edges.set(JSON.stringify([source, target]), { source, target });
  }
  return { nodes, edges: [...edges.values()] };
}
