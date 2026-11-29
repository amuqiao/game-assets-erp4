// 系统状态（ADR-0036 §2，卡片块页）：Y1 的每个组件一张卡（10 秒轮询）；然后是本游戏的系统定时及其健康（S1
// `origin=SYSTEM`，ADR-0040 §2.10：健康从这里读，不进 Y1）、本游戏的配置问题（Y2），以及「平台维护」——平台级系统定时
// （S1 `scope=PLATFORM`、`origin=SYSTEM`：原件回收、Job 临时文件清理）的健康与最近的平台 Job（J1 `scope=PLATFORM`，含内部
// 类型：维护 Job 是 INTERNAL，ADR-0017 §3）。平台级记录在此查看（用户裁定，ADR-0036 §2）。各块独立加载，空块折成一行。
import { getRouteApi, Link } from "@tanstack/react-router";
import { Alert, Card, Col, Descriptions, Flex, Row, Skeleton, Table, Tooltip, Typography } from "antd";
import type { ReactNode } from "react";
import { errorTitle } from "../../api/client.ts";
import { useConfigIssues } from "../../api/queries/config-issues.ts";
import { useJobTypes } from "../../api/queries/games.ts";
import { type JobListQuery, useJobs } from "../../api/queries/jobs.ts";
import { type Schedule, type ScheduleListQuery, useScheduleList } from "../../api/queries/schedules.ts";
import { type SystemStatus, useSystemStatus } from "../../api/queries/system.ts";
import { PageContainer } from "../../components/page-container.tsx";
import { DictTag, StatusTag } from "../../components/status-tag.tsx";
import { COMPONENT_STATUS, JOB_STATE, SCHEDULE_MARKS, SCHEDULE_STATE } from "../../dicts/index.ts";
import { formatAbsolute, formatRelative } from "../../lib/format.ts";

const route = getRouteApi("/games/$gameId/system-status");

const GAME_SYSTEM: ScheduleListQuery = { origin: ["SYSTEM"], sort: ["name"], page_size: 200 };
const PLATFORM_SYSTEM: ScheduleListQuery = { scope: "PLATFORM", origin: ["SYSTEM"], sort: ["name"], page_size: 200 };
const PLATFORM_JOBS: JobListQuery = {
  scope: "PLATFORM",
  visibility: ["PUBLIC", "INTERNAL"],
  root_only: true,
  sort: ["-created_at"],
  page_size: 10,
};

export function SystemStatusPage() {
  const { gameId } = route.useParams();
  const status = useSystemStatus();
  return (
    <PageContainer title="系统状态">
      <Flex vertical gap="middle">
        {status.isPending ? (
          <Skeleton active paragraph={{ rows: 3 }} />
        ) : status.isError ? (
          <Alert type="error" showIcon title={errorTitle(status.error)} />
        ) : (
          <StatusBlocks status={status.data} now={status.dataUpdatedAt} />
        )}
        <GameSchedules gameId={gameId} />
        <ConfigIssues gameId={gameId} />
        <Typography.Title level={5} style={{ margin: "8px 0 0" }}>
          平台维护
        </Typography.Title>
        <PlatformSchedules gameId={gameId} />
        <PlatformJobs gameId={gameId} />
      </Flex>
    </PageContainer>
  );
}

/** 页面的一块：标题与内容、读取失败的问题，或为空时的一行。 */
function Block({
  title,
  query,
  empty,
  extra,
  children,
}: {
  readonly title: string;
  readonly query: { readonly isPending: boolean; readonly error: unknown };
  readonly empty: string | null;
  readonly extra?: ReactNode;
  readonly children: ReactNode;
}) {
  if (empty !== null && !query.isPending && !query.error)
    return (
      <Card size="small" aria-label={title}>
        <Flex gap="small" align="center">
          <Typography.Text strong>{title}</Typography.Text>
          <Typography.Text type="secondary">{empty}</Typography.Text>
        </Flex>
      </Card>
    );
  return (
    <Card size="small" title={title} extra={extra} aria-label={title}>
      {query.error ? (
        <Alert type="error" showIcon title={errorTitle(query.error)} />
      ) : query.isPending ? (
        <Skeleton active paragraph={{ rows: 2 }} />
      ) : (
        children
      )}
    </Card>
  );
}

function Time({ iso, now }: { readonly iso: string | null; readonly now: number }) {
  if (iso === null) return <>—</>;
  return (
    <Tooltip title={formatAbsolute(iso)}>
      <span>{formatRelative(iso, now)}</span>
    </Tooltip>
  );
}

/** 系统定时及其健康：状态（超期的旁边标「超期」）、最近一轮、最近成功。 */
function HealthTable({
  rows,
  name,
}: {
  readonly rows: readonly Schedule[];
  readonly name: (row: Schedule) => ReactNode;
}) {
  const now = Date.now();
  return (
    <Table<Schedule>
      size="small"
      pagination={false}
      rowKey="id"
      dataSource={[...rows]}
      columns={[
        { key: "name", title: "名称", render: (_, row) => name(row) },
        {
          key: "state",
          title: "状态",
          render: (_, row) => (
            <Flex gap={4} align="center">
              <DictTag dict={SCHEDULE_STATE} value={row.state} />
              {row.health?.overdue ? (
                <StatusTag tone={SCHEDULE_MARKS.overdue.tone}>{SCHEDULE_MARKS.overdue.title}</StatusTag>
              ) : null}
            </Flex>
          ),
        },
        {
          key: "round",
          title: "最近一轮",
          render: (_, row) => <Time iso={row.health?.last_round_at ?? null} now={now} />,
        },
        {
          key: "success",
          title: "最近成功",
          render: (_, row) =>
            row.health?.last_success_at == null ? "从未成功" : <Time iso={row.health.last_success_at} now={now} />,
        },
      ]}
    />
  );
}

function GameSchedules({ gameId }: { readonly gameId: string }) {
  const schedules = useScheduleList(gameId, GAME_SYSTEM);
  return (
    <Block
      title="系统定时（本游戏）"
      query={schedules}
      empty={schedules.data?.total === 0 ? "这个游戏没有系统定时" : null}
    >
      <HealthTable
        rows={schedules.data?.items ?? []}
        name={(row) => (
          <Link to="/games/$gameId/schedules" params={{ gameId }} search={{ open: `schedule:${row.id}` }}>
            {row.name}
          </Link>
        )}
      />
    </Block>
  );
}

function ConfigIssues({ gameId }: { readonly gameId: string }) {
  const issues = useConfigIssues(gameId);
  return (
    <Block
      title="配置问题"
      query={issues}
      empty={issues.data?.total === 0 ? "没有配置问题" : null}
      extra={
        <Link to="/games/$gameId/integration" params={{ gameId }} search={{ tab: "config-issues" }}>
          游戏接入
        </Link>
      }
    >
      <Flex vertical gap="small">
        {issues.data?.items.map((issue) => (
          <Alert
            key={`${issue.code}:${issue.object?.id ?? ""}`}
            type="warning"
            showIcon
            title={issue.title}
            description={issue.detail ?? undefined}
          />
        ))}
      </Flex>
    </Block>
  );
}

function PlatformSchedules({ gameId }: { readonly gameId: string }) {
  const schedules = useScheduleList(gameId, PLATFORM_SYSTEM);
  return (
    <Block title="平台定时" query={schedules} empty={schedules.data?.total === 0 ? "没有平台级系统定时" : null}>
      <HealthTable rows={schedules.data?.items ?? []} name={(row) => row.name} />
    </Block>
  );
}

function PlatformJobs({ gameId }: { readonly gameId: string }) {
  const jobs = useJobs(gameId, PLATFORM_JOBS);
  const jobTypes = useJobTypes(gameId);
  const now = Date.now();
  return (
    <Block title="最近的平台 Job" query={jobs} empty={jobs.data?.total === 0 ? "还没有平台 Job" : null}>
      <Table
        size="small"
        pagination={false}
        rowKey="id"
        dataSource={jobs.data?.items ?? []}
        columns={[
          {
            key: "type",
            title: "Job",
            render: (_, row) => jobTypes.data?.items.find((t) => t.type === row.type)?.title ?? row.type,
          },
          {
            key: "state",
            title: "状态",
            render: (_, row) => (
              <Flex gap="small" align="center">
                <DictTag dict={JOB_STATE} value={row.state} />
                {row.failure ? <Typography.Text type="secondary">{row.failure.title}</Typography.Text> : null}
              </Flex>
            ),
          },
          { key: "created", title: "创建", render: (_, row) => <Time iso={row.created_at} now={now} /> },
          { key: "finished", title: "结束", render: (_, row) => <Time iso={row.finished_at} now={now} /> },
        ]}
      />
    </Block>
  );
}

function StatusBlocks({ status, now }: { readonly status: SystemStatus; readonly now: number }) {
  const { database, object_storage, worker, play_gateway } = status;
  const heartbeat = worker.last_heartbeat_at;
  return (
    <Row gutter={[16, 16]}>
      <ComponentCard
        title="数据库"
        state={<DictTag dict={COMPONENT_STATUS} value={database.status} />}
        facts={{ 迁移版本: database.migration_version ?? "—" }}
      />
      <ComponentCard
        title="对象存储"
        state={<DictTag dict={COMPONENT_STATUS} value={object_storage.status} />}
        facts={{}}
      />
      <ComponentCard
        title="Worker"
        state={<DictTag dict={COMPONENT_STATUS} value={worker.status} />}
        facts={{
          最近心跳:
            heartbeat === null ? (
              "—"
            ) : (
              <Tooltip title={formatAbsolute(heartbeat)}>
                <span>{formatRelative(heartbeat, now)}</span>
              </Tooltip>
            ),
        }}
      />
      <ComponentCard
        title="局域网试玩"
        state={<DictTag dict={COMPONENT_STATUS} value={play_gateway.status} />}
        facts={{ 地址: play_gateway.address ?? "—" }}
      />
    </Row>
  );
}

/** A component's card: its state on the right of the title, then its facts (none folds the card to its title). */
function ComponentCard({
  title,
  state,
  facts,
}: {
  readonly title: string;
  readonly state: ReactNode;
  /** Label → value, in display order. */
  readonly facts: Readonly<Record<string, ReactNode>>;
}) {
  const rows = Object.entries(facts);
  return (
    <Col xs={24} md={12} xl={6}>
      <Card
        size="small"
        title={title}
        extra={state}
        styles={{ body: rows.length === 0 ? { display: "none" } : {} }}
        style={{ height: "100%" }}
      >
        <Descriptions
          size="small"
          column={1}
          items={rows.map(([label, value]) => ({ key: label, label, children: value }))}
        />
      </Card>
    </Col>
  );
}
