import { Alert, Button, Flex, Select, Skeleton, Table, Typography } from "antd";
import { useState } from "react";
import { errorTitle } from "../../api/client.ts";
import { isUnfinished, type Job, useJobAttempts, useJobTree } from "../../api/queries/jobs.ts";
import type { OpenRef } from "../../components/detail-drawer.tsx";
import { ProductionFlow } from "../../components/production/production-flow.tsx";
import type { FlowEvidence } from "../../components/production/production-flow-types.ts";
import { DictTag, StatusTag } from "../../components/status-tag.tsx";
import { JOB_STATE, STEP_STATE } from "../../dicts/index.ts";
import { formatElapsed, shortCode } from "../../lib/format.ts";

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
            <Button
              type="link"
              size="small"
              style={{ padding: 0, height: "auto", whiteSpace: "normal" }}
              onClick={() => open(`job:${child.id}`, from)}
            >
              {child.call_key ?? shortCode(child.id)} · {child.type}
            </Button>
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

export function JobProductionFlow({
  gameId,
  job,
  open,
  from,
}: {
  readonly gameId: string;
  readonly job: Job;
  readonly open: OpenRef;
  readonly from: string;
}) {
  const flow = job.basis.flow;
  const attempts = useJobAttempts(gameId, job);
  const hasChildren = flow?.some((node) => node.kind === "CHILD") ?? false;
  const tree = useJobTree(gameId, job.root_job_id, hasChildren, isUnfinished(job));
  const [chosenAttempt, setChosenAttempt] = useState<number | null>(null);
  if (!flow) return <Typography.Text type="secondary">本次任务未记录流程声明，执行情况见过程和任务树</Typography.Text>;
  if (attempts.isPending || (hasChildren && tree.isPending)) return <Skeleton active paragraph={{ rows: 3 }} />;
  if (attempts.isError) return <Alert type="error" showIcon title={errorTitle(attempts.error)} />;
  if (hasChildren && tree.isError) return <Alert type="error" showIcon title={errorTitle(tree.error)} />;
  const selected = attempts.data.items.find((attempt) => attempt.attempt === (chosenAttempt ?? job.attempt));
  const children = tree.data?.items.filter((child) => child.parent_job_id === job.id) ?? [];
  const evidence = new Map<string, FlowEvidence>();
  for (const node of flow) {
    if (node.kind === "CHILD") {
      const records = children.filter((child) => node.child_types?.includes(child.type));
      const states = [...new Set(records.map((child) => child.state))];
      evidence.set(node.key, {
        summary: records.length ? (
          <span style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
            {states.map((state) => (
              <StatusTag key={state} tone={JOB_STATE[state].tone}>
                {JOB_STATE[state].title} {records.filter((child) => child.state === state).length}
              </StatusTag>
            ))}
          </span>
        ) : (
          <Typography.Text type="secondary">未记录执行</Typography.Text>
        ),
        details: records.length ? (
          (close) => (
            <Flex vertical gap="small">
              <Typography.Text type="secondary">子任务当前状态，涵盖整个任务，可能被后续尝试复用</Typography.Text>
              <ChildEvidence
                records={records}
                open={(ref, source) => {
                  close();
                  open(ref, source);
                }}
                from={from}
              />
            </Flex>
          )
        ) : (
          <Typography.Text type="secondary">没有对应的直接子任务记录，请结合参数与执行过程核对</Typography.Text>
        ),
      });
    } else if (node.kind === "STEP") {
      const step = selected?.steps.find((entry) => entry.name === node.key);
      evidence.set(node.key, {
        summary: step ? (
          <DictTag dict={STEP_STATE} value={step.state} />
        ) : (
          <Typography.Text type="secondary">未记录执行</Typography.Text>
        ),
        details: step ? (
          <Flex vertical gap="small">
            <Typography.Text>
              第 {selected?.attempt} 次尝试 · {formatElapsed(step.started_at, step.finished_at) ?? "尚无完整耗时"}
            </Typography.Text>
            {step.error ? (
              <Typography.Text type="danger">
                {step.error.code}
                {step.error.detail ? ` · ${step.error.detail}` : ""}
              </Typography.Text>
            ) : null}
          </Flex>
        ) : (
          <Typography.Text type="secondary">该次尝试没有此步骤记录，不能据此判断跳过或成功</Typography.Text>
        ),
      });
    } else {
      evidence.set(node.key, {
        summary: <DictTag dict={JOB_STATE} value={job.state} />,
        details: (
          <Typography.Text>
            整个任务 · {formatElapsed(job.started_at, job.finished_at) ?? "尚无完整耗时"} · 产出 {job.outputs.count} 件
          </Typography.Text>
        ),
      });
    }
  }
  return (
    <Flex vertical gap="small">
      {attempts.data.items.length > 1 ? (
        <Flex align="center" gap="small">
          <Typography.Text>步骤所属尝试</Typography.Text>
          <Select
            aria-label="步骤所属尝试"
            value={selected?.attempt ?? job.attempt}
            onChange={setChosenAttempt}
            options={attempts.data.items.map((attempt) => ({
              value: attempt.attempt,
              label: `第 ${attempt.attempt} 次`,
            }))}
          />
        </Flex>
      ) : null}
      <ProductionFlow flow={flow} evidence={evidence} />
    </Flex>
  );
}
