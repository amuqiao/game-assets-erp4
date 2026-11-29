// 系统状态 (ADR-0036 §2, card-block template): one card per component of Y1, and the process-level configuration
// problems; an empty block folds to one line. Polled every 10 seconds (`useSystemStatus`). Schedule health and the
// 「平台维护」 section need the schedules and jobs resources (M5, M2) and arrive with them.
import { Alert, Card, Col, Descriptions, Empty, Row, Skeleton, Tooltip, Typography } from "antd";
import type { ReactNode } from "react";
import { errorTitle } from "../../api/client.ts";
import { type SystemStatus, useSystemStatus } from "../../api/queries/system.ts";
import { PageContainer } from "../../components/page-container.tsx";
import { DictTag } from "../../components/status-tag.tsx";
import { COMPONENT_STATUS } from "../../dicts/index.ts";
import { formatAbsolute, formatRelative } from "../../lib/format.ts";

export function SystemStatusPage() {
  const status = useSystemStatus();
  return (
    <PageContainer title="系统状态">
      {status.isPending ? (
        <Skeleton active paragraph={{ rows: 6 }} />
      ) : status.isError ? (
        <Alert type="error" showIcon title={errorTitle(status.error)} />
      ) : (
        <StatusBlocks status={status.data} now={status.dataUpdatedAt} />
      )}
    </PageContainer>
  );
}

function StatusBlocks({ status, now }: { readonly status: SystemStatus; readonly now: number }) {
  const { database, object_storage, worker, play_gateway, config_issues } = status;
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
      <Col span={24}>
        <Card size="small" title="配置问题">
          {config_issues.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有配置问题" style={{ margin: 0 }} />
          ) : (
            <Descriptions
              size="small"
              column={1}
              items={config_issues.map((issue, index) => ({
                key: `${issue.code}:${index}`,
                label: (
                  <Typography.Text type="secondary" code>
                    {issue.code}
                  </Typography.Text>
                ),
                children: (
                  <span>
                    <Typography.Text type="danger">{issue.title}</Typography.Text>
                    {issue.detail ? <div>{issue.detail}</div> : null}
                  </span>
                ),
              }))}
            />
          )}
        </Card>
      </Col>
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
