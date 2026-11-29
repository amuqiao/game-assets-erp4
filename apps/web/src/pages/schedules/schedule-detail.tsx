// A schedule's detail (ADR-0036 §2 定时详情, ADR-0032 §3 详情模板), one body for the drawer and the schedule's own page:
// the header (state with its pause reason, origin, short code), a system schedule's health with the overdue warning
// (ADR-0017 §3), the rule, condition, Job and its frozen parameters, then 执行记录 (its rings, S11; a ring's Job opens
// inside the drawer) and 操作记录 (its audit records). Actions follow the schedule's `actions` (ADR-0010): 立即执行 (S10),
// 暂停 / 恢复 (S8 / S9), 删除 (S7, the one dangerous action, shown directly and confirmed, ADR-0034 §7) and 修改, which
// opens 新建生产's form with this schedule (the same form as creating, ADR-0036 §2; saving returns to this drawer).
import {
  DeleteOutlined,
  EditOutlined,
  ExpandOutlined,
  PauseOutlined,
  PlayCircleOutlined,
  ThunderboltOutlined,
} from "@ant-design/icons";
import type { components } from "@erp4/api-types";
import { useNavigate } from "@tanstack/react-router";
import {
  Alert,
  App,
  Button,
  Collapse,
  Descriptions,
  Flex,
  Popconfirm,
  Result,
  Skeleton,
  Table,
  Tooltip,
  Typography,
  theme,
} from "antd";
import { type ReactNode, useState } from "react";
import { ApiError, errorTitle } from "../../api/client.ts";
import { useJobTypes, useProducts } from "../../api/queries/games.ts";
import {
  type Schedule,
  type ScheduleRun,
  useDeleteSchedule,
  useSchedule,
  useScheduleRuns,
  useToggleSchedule,
  useTriggerSchedule,
} from "../../api/queries/schedules.ts";
import type { DetailKind, DetailProps, OpenRef } from "../../components/detail-drawer.tsx";
import { DictTag, StatusTag } from "../../components/status-tag.tsx";
import {
  JOB_STATE,
  SCHEDULE_MARKS,
  SCHEDULE_ORIGIN,
  SCHEDULE_PAUSE_REASON,
  SCHEDULE_RUN_OUTCOME,
} from "../../dicts/index.ts";
import { formatAbsolute, shortCode } from "../../lib/format.ts";
import { describeRule } from "../../lib/schedule-rule.ts";
import { ScheduleAuditTrail } from "./audit-trail.tsx";
import { ConditionText, ScheduleStateTag } from "./parts.tsx";

type ActionState = components["schemas"]["ActionState"];

const RUNS_PAGE_SIZE = 10;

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

/** One action: enabled or disabled by `actions`, the reason on hover. */
function Action({
  state,
  children,
}: {
  readonly state: ActionState;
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

/** The schedule's actions for the drawer's and the page's header. */
export function ScheduleActions({ gameId, schedule }: { readonly gameId: string; readonly schedule: Schedule }) {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const toggle = useToggleSchedule(gameId);
  const trigger = useTriggerSchedule(gameId);
  const remove = useDeleteSchedule(gameId);
  const fail = (error: unknown) => void message.error(errorTitle(error));
  const { actions } = schedule;
  const resuming = actions.resume.allowed;
  return (
    <Flex gap="small">
      <Action state={actions.trigger}>
        {(disabled) => (
          <Button
            icon={<ThunderboltOutlined />}
            disabled={disabled}
            loading={trigger.isPending}
            onClick={() =>
              trigger.mutate(schedule.id, {
                onSuccess: (job) => void message.success(`已提交 Job ${shortCode(job.id)}`),
                onError: fail,
              })
            }
          >
            立即执行
          </Button>
        )}
      </Action>
      <Action state={resuming ? actions.resume : actions.pause}>
        {(disabled) => (
          <Button
            icon={resuming ? <PlayCircleOutlined /> : <PauseOutlined />}
            disabled={disabled}
            loading={toggle.isPending}
            onClick={() =>
              toggle.mutate({ scheduleId: schedule.id, to: resuming ? "resume" : "pause" }, { onError: fail })
            }
          >
            {resuming ? "恢复" : "暂停"}
          </Button>
        )}
      </Action>
      <Action state={actions.edit}>
        {(disabled) => (
          <Button
            icon={<EditOutlined />}
            disabled={disabled}
            onClick={() =>
              void navigate({
                to: "/games/$gameId/production/new",
                params: { gameId },
                search: { schedule: schedule.id },
              })
            }
          >
            修改
          </Button>
        )}
      </Action>
      <Action state={actions.delete}>
        {(disabled) => (
          <Popconfirm
            title={`删除「${schedule.name}」？`}
            description="执行记录随之删除；它提交过的 Job 仍在生产记录里。"
            okText="删除"
            okButtonProps={{ danger: true }}
            cancelText="不删除"
            disabled={disabled}
            onConfirm={() =>
              remove.mutate(schedule.id, {
                onSuccess: () => {
                  void message.success("已删除");
                  void navigate({ to: "/games/$gameId/schedules", params: { gameId } });
                },
                onError: fail,
              })
            }
          >
            <Button danger icon={<DeleteOutlined />} disabled={disabled} loading={remove.isPending}>
              删除
            </Button>
          </Popconfirm>
        )}
      </Action>
    </Flex>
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

/** 执行记录: the schedule's rings, newest first; a ring's Job opens inside the drawer. */
function Runs({
  gameId,
  schedule,
  open,
}: {
  readonly gameId: string;
  readonly schedule: Schedule;
  readonly open: OpenRef;
}) {
  const [page, setPage] = useState(1);
  const runs = useScheduleRuns(gameId, schedule.id, { sort: ["-due_at"], page, page_size: RUNS_PAGE_SIZE });
  if (runs.isError) return <Alert type="error" showIcon title={errorTitle(runs.error)} />;
  return (
    <Table<ScheduleRun>
      aria-label="执行记录"
      size="small"
      rowKey="id"
      loading={runs.isPending}
      dataSource={runs.data?.items ?? []}
      locale={{ emptyText: "还没响过" }}
      pagination={{
        current: page,
        pageSize: RUNS_PAGE_SIZE,
        total: runs.data?.total ?? 0,
        hideOnSinglePage: true,
        showSizeChanger: false,
        onChange: setPage,
      }}
      columns={[
        { key: "due", title: "到期时刻", render: (_, run) => formatAbsolute(run.due_at) },
        {
          key: "outcome",
          title: "结果",
          render: (_, run) => (
            <Flex gap={4} align="center">
              <DictTag dict={SCHEDULE_RUN_OUTCOME} value={run.outcome} />
              {run.manual ? (
                <StatusTag tone={SCHEDULE_MARKS.manual.tone}>{SCHEDULE_MARKS.manual.title}</StatusTag>
              ) : null}
            </Flex>
          ),
        },
        {
          key: "job",
          title: "Job",
          render: (_, run) =>
            run.job === null ? (
              "—"
            ) : (
              <Flex gap={4} align="center">
                <Typography.Link code onClick={() => open(`job:${run.job?.id}`, schedule.name)}>
                  {shortCode(run.job.id)}
                </Typography.Link>
                <DictTag dict={JOB_STATE} value={run.job.state} />
              </Flex>
            ),
        },
        { key: "detail", title: "说明", render: (_, run) => run.detail ?? "—" },
      ]}
    />
  );
}

export interface ScheduleDetailProps {
  readonly gameId: string;
  readonly schedule: Schedule;
  readonly open: OpenRef;
}

export function ScheduleDetail({ gameId, schedule, open }: ScheduleDetailProps) {
  const jobTypes = useJobTypes(gameId);
  const products = useProducts(gameId);
  const jobTitle = jobTypes.data?.items.find((t) => t.type === schedule.job.type)?.title ?? schedule.job.type;
  const { health, pause_reason: paused } = schedule;
  return (
    <Flex vertical gap="large">
      <Flex gap="small" align="center" wrap>
        <ScheduleStateTag schedule={schedule} />
        <DictTag dict={SCHEDULE_ORIGIN} value={schedule.origin} />
        <Typography.Text code copyable={{ text: schedule.id, tooltips: ["复制完整 id", "已复制"] }}>
          {shortCode(schedule.id)}
        </Typography.Text>
      </Flex>
      {health?.overdue ? (
        <Alert
          type="warning"
          showIcon
          title="系统定时超期：最近三个周期没有成功执行"
          description={`最近成功：${health.last_success_at === null ? "从未成功" : formatAbsolute(health.last_success_at)}`}
        />
      ) : null}
      {paused === null ? null : (
        <Alert
          type="warning"
          showIcon
          title={`已暂停：${SCHEDULE_PAUSE_REASON[paused.reason].title}`}
          description={paused.detail}
        />
      )}
      <Descriptions
        size="small"
        column={2}
        items={[
          { key: "rule", label: "执行方式", children: describeRule(schedule.rule) },
          {
            key: "next",
            label: "下次执行",
            children: schedule.next_run_at === null ? "—" : formatAbsolute(schedule.next_run_at),
          },
          { key: "job", label: "Job 类型", children: jobTitle },
          {
            key: "condition",
            label: "条件",
            children: (
              <ConditionText gameId={gameId} condition={schedule.condition} products={products.data?.items ?? []} />
            ),
          },
          { key: "failures", label: "连续失败", children: `${schedule.consecutive_failures} 次` },
          { key: "created", label: "创建时间", children: formatAbsolute(schedule.created_at) },
          ...(health === null
            ? []
            : [
                {
                  key: "round",
                  label: "最近一轮",
                  children: health.last_round_at === null ? "—" : formatAbsolute(health.last_round_at),
                },
                {
                  key: "success",
                  label: "最近成功",
                  children: health.last_success_at === null ? "从未成功" : formatAbsolute(health.last_success_at),
                },
              ]),
        ]}
      />
      <Collapse
        size="small"
        items={[{ key: "params", label: "参数", children: <Json value={schedule.job.params} /> }]}
      />
      <Section title="执行记录">
        <Runs gameId={gameId} schedule={schedule} open={open} />
      </Section>
      <Section title="操作记录">
        <ScheduleAuditTrail gameId={gameId} scheduleId={schedule.id} />
      </Section>
    </Flex>
  );
}

/** Loads the schedule and shows its detail, or why it cannot. */
function ScheduleDetailLoader({ gameId, id, open }: DetailProps) {
  const schedule = useSchedule(gameId, id);
  if (schedule.isPending) return <Skeleton active paragraph={{ rows: 8 }} />;
  if (schedule.isError)
    return schedule.error instanceof ApiError && schedule.error.status === 404 ? (
      <Result status="404" title="没有这个定时生产" subTitle={schedule.error.title} />
    ) : (
      <Alert type="error" showIcon title={errorTitle(schedule.error)} />
    );
  return <ScheduleDetail gameId={gameId} schedule={schedule.data} open={open} />;
}

function ScheduleTitle({ gameId, id }: DetailProps) {
  const navigate = useNavigate();
  const schedule = useSchedule(gameId, id);
  return (
    <Flex gap={4} align="center">
      <span>{schedule.data?.name ?? "定时生产"}</span>
      <Tooltip title="打开整页">
        <Button
          type="text"
          size="small"
          aria-label="打开整页"
          icon={<ExpandOutlined />}
          onClick={() =>
            void navigate({ to: "/games/$gameId/schedules/$scheduleId", params: { gameId, scheduleId: id } })
          }
        />
      </Tooltip>
    </Flex>
  );
}

function ScheduleExtra({ gameId, id }: DetailProps) {
  const schedule = useSchedule(gameId, id);
  return schedule.data ? <ScheduleActions gameId={gameId} schedule={schedule.data} /> : null;
}

/** The schedule as a kind of the detail drawer (registered by the app shell). */
export const SCHEDULE_DETAIL: DetailKind = { Title: ScheduleTitle, Extra: ScheduleExtra, Body: ScheduleDetailLoader };
