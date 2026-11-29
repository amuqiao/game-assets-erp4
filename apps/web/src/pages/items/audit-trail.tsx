// The item's 「操作记录」 section (ADR-0021 §3, ADR-0036 件详情): the operation log filtered to this item (U1 by object),
// newest first, ten a page, read-only: when, what, from where and how many fields changed; 「查看全部」 opens 操作记录
// filtered to it (its before / after, its requests).
import { Link } from "@tanstack/react-router";
import { Alert, Flex, Table } from "antd";
import { useState } from "react";
import { errorTitle } from "../../api/client.ts";
import { type AuditRecord, useAuditRecords } from "../../api/queries/audit.ts";
import { AUDIT_ACTION, REQUEST_SOURCE } from "../../dicts/index.ts";
import { formatAbsolute } from "../../lib/format.ts";

const PAGE_SIZE = 10;

export function ItemAuditTrail({ gameId, itemId }: { readonly gameId: string; readonly itemId: string }) {
  const [page, setPage] = useState(1);
  const records = useAuditRecords(gameId, {
    object_kind: ["ITEM"],
    object_id: itemId,
    sort: ["-occurred_at"],
    page,
    page_size: PAGE_SIZE,
  });
  if (records.isError) return <Alert type="error" showIcon title={errorTitle(records.error)} />;
  return (
    <Flex vertical gap="small" align="flex-end">
      <Table<AuditRecord>
        style={{ width: "100%" }}
        aria-label="操作记录"
        size="small"
        rowKey="id"
        loading={records.isPending}
        dataSource={records.data?.items ?? []}
        locale={{ emptyText: "还没有操作记录" }}
        pagination={{
          current: page,
          pageSize: PAGE_SIZE,
          total: records.data?.total ?? 0,
          hideOnSinglePage: true,
          showSizeChanger: false,
          onChange: setPage,
        }}
        columns={[
          { key: "at", title: "时间", render: (_, row) => formatAbsolute(row.occurred_at) },
          { key: "action", title: "动作", render: (_, row) => AUDIT_ACTION[row.action].title },
          { key: "source", title: "来源", render: (_, row) => REQUEST_SOURCE[row.source].title },
          {
            key: "changes",
            title: "改动",
            align: "right",
            render: (_, row) => (row.changes.length === 0 ? "—" : `${row.changes.length} 处`),
          },
        ]}
      />
      <Link to="/games/$gameId/audit-records" params={{ gameId }} search={{ kind: ["ITEM"], object: itemId }}>
        查看全部
      </Link>
    </Flex>
  );
}
