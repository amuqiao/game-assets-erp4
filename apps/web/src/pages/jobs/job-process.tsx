// A Job's process (ADR-0036 §2 Job 详情, ADR-0040 J11): each attempt with its steps as a timeline — the engine's own
// steps in Chinese and de-emphasised (`platformStepTitle`), a game's steps by their names — and the Job's tree (the
// other Jobs under the same root, J1 `root_job_id`), whose rows open inside the drawer.
import { Alert, Card, Flex, Skeleton, Table, Timeline, Typography } from "antd";
import { errorTitle } from "../../api/client.ts";
import type { JobType } from "../../api/queries/games.ts";
import { type Job, useJobAttempts, useJobs } from "../../api/queries/jobs.ts";
import type { OpenRef } from "../../components/detail-drawer.tsx";
import { DictTag } from "../../components/status-tag.tsx";
import { platformStepTitle, STEP_STATE } from "../../dicts/index.ts";
import { formatAbsolute, formatElapsed, shortCode } from "../../lib/format.ts";
import { callKeyTitle, JobStateTag, jobTypeTitle } from "./parts.tsx";

const STEP_COLORS = { RUNNING: "blue", SUCCEEDED: "green", FAILED: "red", CANCELED: "gray" } as const;

export function JobAttempts({ gameId, job }: { readonly gameId: string; readonly job: Job }) {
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
                      <Typography.Text strong>{step.name}</Typography.Text>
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

/** The Job's tree: every Job under its root, the shown one excluded; empty for a Job without children or parent. */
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
  const rows = tree.data.items.filter((other) => other.id !== job.id);
  return (
    <Table<Job>
      size="small"
      pagination={false}
      rowKey="id"
      dataSource={rows}
      onRow={(row) => ({ style: { cursor: "pointer" }, onClick: () => open(`job:${row.id}`, from) })}
      columns={[
        {
          key: "type",
          title: "Job",
          render: (_, row) => (
            <Flex gap={4} align="center">
              <Typography.Link>{jobTypeTitle(jobTypes, row.type)}</Typography.Link>
              <Typography.Text type="secondary">
                {row.id === job.root_job_id ? "根" : (callKeyTitle(row.call_key) ?? shortCode(row.id))}
              </Typography.Text>
            </Flex>
          ),
        },
        { key: "state", title: "状态", render: (_, row) => <JobStateTag job={row} /> },
        {
          key: "elapsed",
          title: "耗时",
          align: "right",
          render: (_, row) => formatElapsed(row.started_at, row.finished_at) ?? "—",
        },
      ]}
    />
  );
}
