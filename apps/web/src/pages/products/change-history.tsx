// 产品详情里的变更历史（G15，ADR-0043 §1）：每次生效的类别、影响件数与时间，按时间倒序。
import { Skeleton, Table, Typography } from "antd";
import { errorTitle } from "../../api/client.ts";
import { useProductChanges } from "../../api/queries/product-plan.ts";
import { DictTag } from "../../components/status-tag.tsx";
import { PRODUCT_CHANGE_RECORD_CATEGORY } from "../../dicts/index.ts";
import { formatAbsolute } from "../../lib/format.ts";

export function ChangeHistory({ gameId, productId }: { readonly gameId: string; readonly productId: string }) {
  const changes = useProductChanges(gameId, productId);
  if (changes.isPending) return <Skeleton active />;
  if (changes.isError) return <Typography.Text type="danger">{errorTitle(changes.error)}</Typography.Text>;
  return (
    <Table
      size="small"
      pagination={false}
      rowKey="id"
      dataSource={changes.data.items}
      locale={{ emptyText: "没有变更记录" }}
      columns={[
        { title: "时间", dataIndex: "created_at", render: (v: string) => formatAbsolute(v) },
        {
          title: "类别",
          dataIndex: "category",
          render: (v: keyof typeof PRODUCT_CHANGE_RECORD_CATEGORY) => (
            <DictTag dict={PRODUCT_CHANGE_RECORD_CATEGORY} value={v} />
          ),
        },
        { title: "涉及件", dataIndex: "items_affected" },
        { title: "进回收站", dataIndex: "items_trashed" },
      ]}
    />
  );
}
