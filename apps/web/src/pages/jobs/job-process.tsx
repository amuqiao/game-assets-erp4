// Job 的过程（ADR-0036 §2 Job 详情，ADR-0040 J11）：每次尝试的步骤时间线——引擎自己的步骤用中文、淡化显示
// （`platformStepTitle`），游戏的步骤用其 Job 类型声明的标题（G3 `JobType.steps`，ADR-0027；声明是可选的，没声明的步骤
// 显示步骤键）；以及 Job 树（同一根下的 Job，J1 `root_job_id`，按父子嵌套并标出当前 Job），点行在抽屉内打开。
import { Alert, Card, Checkbox, Flex, Skeleton, Table, Timeline, Typography, theme } from "antd";
import { useState } from "react";
import { errorTitle } from "../../api/client.ts";
import type { JobType } from "../../api/queries/games.ts";
import { type Job, useJobAttempts, useJobs } from "../../api/queries/jobs.ts";
import type { OpenRef } from "../../components/detail-drawer.tsx";
import { DictTag, StatusTag } from "../../components/status-tag.tsx";
import { platformStepTitle, STEP_STATE } from "../../dicts/index.ts";
import { MARK } from "../../dicts/tone.ts";
import { formatAbsolute, formatElapsed, shortCode } from "../../lib/format.ts";
import { callKeyTitle, JobStateTag, JobTypeKey, jobTypeTitle } from "./parts.tsx";

const STEP_COLORS = { RUNNING: "blue", SUCCEEDED: "green", FAILED: "red", CANCELED: "gray" } as const;

export function JobAttempts({
  gameId,
  job,
  jobType,
}: {
  readonly gameId: string;
  readonly job: Job;
  readonly jobType: JobType | undefined;
}) {
  const attempts = useJobAttempts(gameId, job);
  if (attempts.isPending) return <Skeleton active paragraph={{ rows: 3 }} />;
  if (attempts.isError) return <Alert type="error" showIcon title={errorTitle(attempts.error)} />;
  if (attempts.data.items.length === 0) return <Typography.Text type="secondary">还没有开始</Typography.Text>;
  return (
    <Flex vertical gap="small">
      {attempts.data.items.map((attempt) => (
        <Card
          key={attempt.attempt}
          size="small"
          title={
            <Flex gap="small" align="center">
              <span>第 {attempt.attempt} 次尝试</span>
              <JobStateTag job={{ state: attempt.state, progress: null }} />
              <Typography.Text type="secondary" style={{ fontWeight: "normal" }}>
                {attempt.started_at === null ? "" : formatAbsolute(attempt.started_at)}
                {formatElapsed(attempt.started_at, attempt.finished_at) === null
                  ? ""
                  : ` · ${formatElapsed(attempt.started_at, attempt.finished_at)}`}
              </Typography.Text>
            </Flex>
          }
        >
          {attempt.failure === null ? null : (
            <Alert type="error" showIcon title={attempt.failure.title} style={{ marginBottom: 8 }} />
          )}
          <Timeline
            items={attempt.steps.map((step, index) => {
              const platform = platformStepTitle(step.name);
              const elapsed = formatElapsed(step.started_at, step.finished_at);
              return {
                key: `${step.name}-${index}`,
                color: STEP_COLORS[step.state],
                content: (
                  <Flex gap="small" align="center" wrap>
                    {platform === null ? (
                      <Typography.Text strong>
                        {jobType?.steps.find((declared) => declared.key === step.name)?.title ?? step.name}
                      </Typography.Text>
                    ) : (
                      <Typography.Text type="secondary">{platform}</Typography.Text>
                    )}
                    {step.state === "SUCCEEDED" ? null : <DictTag dict={STEP_STATE} value={step.state} />}
                    {elapsed === null ? null : <Typography.Text type="secondary">{elapsed}</Typography.Text>}
                    {step.error === null ? null : <Typography.Text type="danger">{step.error.code}</Typography.Text>}
                  </Flex>
                ),
              };
            })}
          />
        </Card>
      ))}
    </Flex>
  );
}

/** A Job of the tree with the Jobs it submitted (antd's tree data: `children` only where there are any). */
export interface TreeNode {
  readonly job: Job;
  readonly children?: TreeNode[];
}

/** The tree of `jobs` by `parent_job_id`, in their order; a Job whose parent is not among them is a top node. */
export function buildJobTree(jobs: readonly Job[]): TreeNode[] {
  const ids = new Set(jobs.map((entry) => entry.id));
  const nodeOf = (entry: Job): TreeNode => {
    const children = jobs.filter((child) => child.parent_job_id === entry.id).map(nodeOf);
    return children.length === 0 ? { job: entry } : { job: entry, children };
  };
  return jobs.filter((entry) => entry.parent_job_id === null || !ids.has(entry.parent_job_id)).map(nodeOf);
}

const parentIds = (nodes: readonly TreeNode[]): string[] =>
  nodes.flatMap((node) => (node.children ? [node.job.id, ...parentIds(node.children)] : []));

/**
 * The Job's whole tree under its root, nested by parent, every level unfolded, the shown Job marked (「当前」, not a
 * link); empty for a Job without children or parent. The list page unfolds one level only; the full tree lives here.
 * Jobs of internal types (pure sub-steps) are hidden until 「显示内部子 Job」 is ticked; the shown Job always stays.
 */
export function JobTree({
  gameId,
  job,
  jobTypes,
  open,
  from,
}: {
  readonly gameId: string;
  readonly job: Job;
  readonly jobTypes: readonly JobType[] | undefined;
  readonly open: OpenRef;
  readonly from: string;
}) {
  const { token } = theme.useToken();
  const [showInternal, setShowInternal] = useState(false);
  const inTree = job.child_count > 0 || job.parent_job_id !== null;
  const tree = useJobs(
    gameId,
    {
      root_job_id: job.root_job_id,
      visibility: ["PUBLIC", "INTERNAL"],
      sort: ["created_at"],
      page_size: 200,
    },
    inTree,
  );
  if (!inTree) return null;
  if (tree.isPending) return <Skeleton active paragraph={{ rows: 2 }} />;
  if (tree.isError) return <Alert type="error" showIcon title={errorTitle(tree.error)} />;
  const all = tree.data.items.some((other) => other.id === job.id) ? tree.data.items : [job, ...tree.data.items];
  const internalTypes = new Set(jobTypes?.filter((t) => t.visibility === "INTERNAL").map((t) => t.type));
  const hidden = all.filter((row) => row.id !== job.id && internalTypes.has(row.type)).length;
  const nodes = buildJobTree(
    showInternal ? all : all.filter((row) => row.id === job.id || !internalTypes.has(row.type)),
  );
  return (
    <Flex vertical gap="small">
      {hidden === 0 ? null : (
        <Checkbox checked={showInternal} onChange={(e) => setShowInternal(e.target.checked)}>
          显示内部子 Job（{hidden} 个）
        </Checkbox>
      )}
      <Table<TreeNode>
        size="small"
        aria-label="Job 树"
        pagination={false}
        rowKey={(node) => node.job.id}
        dataSource={nodes}
        expandable={{ expandedRowKeys: parentIds(nodes), showExpandColumn: true }}
        onRow={(node) =>
          node.job.id === job.id
            ? { "aria-current": true, style: { background: token.controlItemBgActive } }
            : { style: { cursor: "pointer" }, onClick: () => open(`job:${node.job.id}`, from) }
        }
        columns={[
          {
            key: "type",
            title: "Job",
            render: (_, { job: row }) => (
              <Flex gap={4} align="center" style={{ display: "inline-flex" }}>
                {row.id === job.id ? (
                  <Typography.Text strong>{jobTypeTitle(jobTypes, row.type)}</Typography.Text>
                ) : (
                  <Typography.Link>{jobTypeTitle(jobTypes, row.type)}</Typography.Link>
                )}
                <JobTypeKey type={row.type} />
                <Typography.Text type="secondary">
                  {row.id === job.root_job_id ? "根" : (callKeyTitle(row.call_key) ?? shortCode(row.id))}
                </Typography.Text>
                {row.id === job.id ? <StatusTag tone={MARK}>当前</StatusTag> : null}
              </Flex>
            ),
          },
          { key: "state", title: "状态", render: (_, { job: row }) => <JobStateTag job={row} /> },
          {
            key: "elapsed",
            title: "耗时",
            align: "right",
            render: (_, { job: row }) => formatElapsed(row.started_at, row.finished_at) ?? "—",
          },
        ]}
      />
    </Flex>
  );
}
