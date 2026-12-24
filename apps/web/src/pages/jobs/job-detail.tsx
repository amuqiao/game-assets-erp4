// A Job's detail (ADR-0036 §2 Job 详情, ADR-0032 §3 详情模板), one body for the drawer and the Job's own page: the
// header (state, source, attempt, times, cost), the failure with its hint, 产出 and 输入件, 过程 (attempts and steps,
// the Job's tree), the frozen parameters and result folded as JSON, and 操作记录 (its audit records). Actions follow the
// Job's `actions` (ADR-0010): 标记已处理 / 取消已处理 (J7), 重试 (from the root, or a failed node of its chain), 取消,
// 以此参数再生产 (to 新建生产, prefilled from this Job; not shown for a type that cannot be submitted at all, such as an
// object action, ADR-0014 §3). An album action
// (allocate, export) shows its own result summary and, refused by an exporter, its problems. A Job that buys images shows
// its tree's candidate images (evidence) with 「用它重选」.
import { CheckOutlined, DownOutlined, ExpandOutlined, RedoOutlined, StopOutlined } from "@ant-design/icons";
import type { components } from "@erp4/api-types";
import { useNavigate } from "@tanstack/react-router";
import {
  Alert,
  App,
  Button,
  Collapse,
  Descriptions,
  Dropdown,
  Flex,
  Popconfirm,
  Result,
  Skeleton,
  Space,
  Tooltip,
  Typography,
  theme,
} from "antd";
import type { ReactNode } from "react";
import { ApiError, errorTitle } from "../../api/client.ts";
import { useJobTypes, useProducts } from "../../api/queries/games.ts";
import { type Job, useCancelJob, useJob, useJobs, useRetryJob, useSetJobHandled } from "../../api/queries/jobs.ts";
import type { DetailKind, DetailProps, OpenRef } from "../../components/detail-drawer.tsx";
import { CopyJobInfo, JobTypeKey } from "../../components/production/job-reference.tsx";
import { DictTag } from "../../components/status-tag.tsx";
import { COST_STATUS } from "../../dicts/index.ts";
import { formatAbsolute, formatCost, formatElapsed, shortCode } from "../../lib/format.ts";
import { JobAuditTrail } from "./audit-trail.tsx";
import { generatesAudio, JobAudioEvidence } from "./job-audio-evidence.tsx";
import { buysImages, JobEvidence } from "./job-evidence.tsx";
import { JobProductionFlow } from "./job-flow.tsx";
import { JobInputs, JobOutputs } from "./job-outputs.tsx";
import { JobAttempts, JobTree } from "./job-process.tsx";
import { AlbumActionResult, FailureProblems, isAlbumAction } from "./object-action.tsx";
import { callKeyTitle, JobSource, JobStateTag, jobTypeTitle } from "./parts.tsx";

function Section({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section aria-label={title}>
      <Typography.Title level={5} style={{ marginTop: 0 }}>
        {title}
      </Typography.Title>
      {children}
    </section>
  );
}

function Json({ value }: { readonly value: unknown }) {
  const { token } = theme.useToken();
  return (
    <pre
      style={{
        margin: 0,
        maxHeight: 360,
        overflow: "auto",
        padding: token.paddingSM,
        background: token.colorFillQuaternary,
        borderRadius: token.borderRadius,
        fontFamily: token.fontFamilyCode,
        fontSize: token.fontSizeSM,
      }}
    >
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}

/** One action: enabled or disabled by `actions`, the reason on hover. */
function Action({
  state,
  children,
}: {
  readonly state: components["schemas"]["ActionState"];
  readonly children: (disabled: boolean) => ReactNode;
}) {
  if (state.allowed) return <>{children(false)}</>;
  return (
    <Tooltip title={state.reason ?? "当前不能执行"}>
      {/* A disabled button gets no pointer events, so the tooltip sits on a wrapper. */}
      <span>{children(true)}</span>
    </Tooltip>
  );
}

/** The refusal of 以此参数再生产 for a type nobody submits through J3 (object actions, internal types): no button. */
const NOT_SUBMITTABLE = "JOB_TYPE_NOT_SUBMITTABLE";

/** The Job's actions for the drawer's and the page's header. */
export function JobActions({ gameId, job }: { readonly gameId: string; readonly job: Job }) {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const jobTypes = useJobTypes(gameId);
  const retry = useRetryJob(gameId);
  const cancel = useCancelJob(gameId);
  const handled = useSetJobHandled(gameId);
  // A failed node of the chain can be retried from (ADR-0015 §4): the failed Jobs under this root.
  const failedNodes = useJobs(
    gameId,
    { root_job_id: job.id, state: ["FAILED"], visibility: ["PUBLIC", "INTERNAL"], page_size: 200 },
    job.actions.retry.allowed && job.child_count > 0,
  ).data?.items.filter((node) => node.id !== job.id);
  const fail = (error: unknown) => void message.error(errorTitle(error));
  const doRetry = (nodeJobId?: string) =>
    retry.mutate({ jobId: job.id, ...(nodeJobId === undefined ? {} : { nodeJobId }) }, { onError: fail });
  return (
    <Flex gap="small">
      {job.actions.rerun.reason_code === NOT_SUBMITTABLE ? null : (
        <Action state={job.actions.rerun}>
          {(disabled) => (
            <Button
              disabled={disabled}
              onClick={() =>
                void navigate({
                  to: "/games/$gameId/production/new",
                  params: { gameId },
                  search: { type: job.type, from_job: job.id },
                })
              }
            >
              以此参数再生产
            </Button>
          )}
        </Action>
      )}
      <Action state={job.actions.retry}>
        {(disabled) =>
          failedNodes && failedNodes.length > 0 ? (
            <Space.Compact>
              <Button icon={<RedoOutlined />} disabled={disabled} loading={retry.isPending} onClick={() => doRetry()}>
                重试
              </Button>
              <Dropdown
                menu={{
                  items: failedNodes.map((node) => ({
                    key: node.id,
                    label: `从「${jobTypeTitle(jobTypes.data?.items, node.type)} ${callKeyTitle(node.call_key) ?? shortCode(node.id)}」重试`,
                  })),
                  onClick: ({ key }) => doRetry(key),
                }}
              >
                <Button aria-label="选择重试的节点" icon={<DownOutlined />} disabled={disabled} />
              </Dropdown>
            </Space.Compact>
          ) : (
            <Button icon={<RedoOutlined />} disabled={disabled} loading={retry.isPending} onClick={() => doRetry()}>
              重试
            </Button>
          )
        }
      </Action>
      <Action state={job.actions.set_handled}>
        {(disabled) => (
          <Button
            icon={<CheckOutlined />}
            disabled={disabled}
            loading={handled.isPending}
            onClick={() => handled.mutate({ jobId: job.id, handled: !job.handled }, { onError: fail })}
          >
            {job.handled ? "取消已处理" : "标记已处理"}
          </Button>
        )}
      </Action>
      <Action state={job.actions.cancel}>
        {(disabled) => (
          <Popconfirm
            title="取消这个 Job？"
            description="它下面未结束的子 Job 一起取消。"
            okText="取消 Job"
            cancelText="不取消"
            disabled={disabled}
            onConfirm={() => cancel.mutate(job.id, { onError: fail })}
          >
            <Button danger icon={<StopOutlined />} disabled={disabled} loading={cancel.isPending}>
              取消
            </Button>
          </Popconfirm>
        )}
      </Action>
    </Flex>
  );
}

export interface JobDetailProps {
  readonly gameId: string;
  readonly job: Job;
  readonly open: OpenRef;
}

export function JobDetail({ gameId, job, open }: JobDetailProps) {
  const jobTypes = useJobTypes(gameId);
  const products = useProducts(gameId);
  const jobType = jobTypes.data?.items.find((entry) => entry.type === job.type);
  const name = jobTypeTitle(jobTypes.data?.items, job.type);
  const elapsed = formatElapsed(job.started_at, job.finished_at);
  const shared = { gameId, job, jobType, products: products.data?.items ?? [], open, from: name };
  return (
    <Flex vertical gap="large">
      <Flex gap="small" align="center" wrap>
        <JobStateTag job={job} />
        <Typography.Text code copyable={{ text: job.id, tooltips: ["复制执行 ID", "已复制"] }}>
          {shortCode(job.id)}
        </Typography.Text>
        <CopyJobInfo gameId={gameId} products={shared.products} definition={jobType} record={job} />
        <JobProductionFlow
          key={job.id}
          gameId={gameId}
          job={job}
          types={jobTypes.data?.items}
          open={open}
          from={name}
        />
      </Flex>
      <Descriptions
        size="small"
        column={2}
        items={[
          { key: "type", label: "类型键", children: <JobTypeKey type={job.type} /> },
          { key: "source", label: "来源", children: <JobSource job={job} /> },
          { key: "attempt", label: "尝试", children: `第 ${job.attempt} 次` },
          { key: "created", label: "创建时间", children: formatAbsolute(job.created_at) },
          { key: "started", label: "开始时间", children: job.started_at ? formatAbsolute(job.started_at) : "—" },
          { key: "finished", label: "结束时间", children: job.finished_at ? formatAbsolute(job.finished_at) : "—" },
          { key: "elapsed", label: "耗时", children: elapsed ?? "—" },
          {
            key: "cost",
            label: "费用",
            children:
              job.cost === null ? (
                "免费"
              ) : (
                <Flex gap={4} align="center">
                  {formatCost(job.cost.micros)}
                  <DictTag dict={COST_STATUS} value={job.cost.status} />
                </Flex>
              ),
          },
          ...(job.parent_job_id === null
            ? []
            : [
                {
                  key: "parent",
                  label: "上级 Job",
                  children: (
                    <Typography.Link onClick={() => open(`job:${job.parent_job_id}`, name)}>
                      {shortCode(job.parent_job_id)}
                    </Typography.Link>
                  ),
                },
              ]),
        ]}
      />
      {job.failure === null ? null : (
        <Alert
          type="error"
          showIcon
          title={job.failure.title}
          description={
            (job.failure.problems?.length ?? 0) > 0 ? (
              <FailureProblems gameId={gameId} job={job} />
            ) : (
              (job.failure.hint ?? undefined)
            )
          }
          action={job.failure.retryable ? undefined : <Typography.Text type="secondary">不可重试</Typography.Text>}
        />
      )}
      <Section title={isAlbumAction(job) ? "结果" : "产出"}>
        {isAlbumAction(job) ? <AlbumActionResult gameId={gameId} job={job} /> : <JobOutputs {...shared} />}
      </Section>
      {jobTypes.data !== undefined && buysImages(job.type, jobTypes.data.items) ? (
        <Section title="候选图">
          <JobEvidence gameId={gameId} job={job} all={jobTypes.data.items} />
        </Section>
      ) : null}
      {jobTypes.data !== undefined && generatesAudio(job.type, jobTypes.data.items) ? (
        <Section title="候选音频">
          <JobAudioEvidence gameId={gameId} job={job} />
        </Section>
      ) : null}
      <Section title="输入件">
        <JobInputs {...shared} />
      </Section>
      <Section title="过程">
        <JobAttempts gameId={gameId} job={job} />
      </Section>
      {job.child_count > 0 || job.parent_job_id !== null ? (
        <Section title="Job 树">
          <JobTree gameId={gameId} job={job} jobTypes={jobTypes.data?.items} open={open} from={name} />
        </Section>
      ) : null}
      <Collapse
        size="small"
        items={[
          { key: "params", label: "参数", children: <Json value={job.params} /> },
          { key: "result", label: "结果", children: <Json value={job.result} /> },
        ]}
      />
      <Section title="操作记录">
        <JobAuditTrail gameId={gameId} jobId={job.id} />
      </Section>
    </Flex>
  );
}

/** Loads the Job and shows its detail, or why it cannot. */
function JobDetailLoader({ gameId, id, open }: DetailProps) {
  const job = useJob(gameId, id);
  if (job.isPending) return <Skeleton active paragraph={{ rows: 8 }} />;
  if (job.isError)
    return job.error instanceof ApiError && job.error.status === 404 ? (
      <Result status="404" title="没有这个 Job" subTitle={job.error.title} />
    ) : (
      <Alert type="error" showIcon title={errorTitle(job.error)} />
    );
  return <JobDetail gameId={gameId} job={job.data} open={open} />;
}

function JobTitle({ gameId, id }: DetailProps) {
  const navigate = useNavigate();
  const job = useJob(gameId, id);
  const jobTypes = useJobTypes(gameId);
  return (
    <Flex gap={4} align="center">
      <span>{job.data ? jobTypeTitle(jobTypes.data?.items, job.data.type) : "Job"}</span>
      <Tooltip title="打开整页">
        <Button
          type="text"
          size="small"
          aria-label="打开整页"
          icon={<ExpandOutlined />}
          onClick={() => void navigate({ to: "/games/$gameId/jobs/$jobId", params: { gameId, jobId: id } })}
        />
      </Tooltip>
    </Flex>
  );
}

function JobExtra({ gameId, id }: DetailProps) {
  const job = useJob(gameId, id);
  return job.data ? <JobActions gameId={gameId} job={job.data} /> : null;
}

/** The Job as a kind of the detail drawer (registered by the app shell). */
export const JOB_DETAIL: DetailKind = { Title: JobTitle, Extra: JobExtra, Body: JobDetailLoader };
