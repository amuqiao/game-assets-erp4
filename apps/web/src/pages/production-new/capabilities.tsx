import { CheckOutlined, TableOutlined } from "@ant-design/icons";
import { Button, Flex, Modal, Table, Tag, Typography } from "antd";
import { useState } from "react";
import type { JobType, Product } from "../../api/queries/games.ts";
import { JobTypeKey } from "../../components/production/job-reference.tsx";
import { byRoute } from "./methods.ts";

interface Props {
  readonly all: readonly JobType[];
  readonly products: readonly Product[];
  readonly selected: string;
  readonly choose: (entry: JobType, value: string) => void;
}

/** 只比较同一维度。每一行保留自己的入口和可选值，跨产品不借用其他方法的参数名。 */
export function Capabilities({ all, products, selected, choose }: Props) {
  const [open, setOpen] = useState(false);
  const titles = new Map(products.map((p) => [p.id, p.title]));
  const rows = all.flatMap((entry) => {
    const m = entry.production_method;
    if (entry.visibility !== "PUBLIC" || !m?.axis || m.entry_type !== entry.type || !titles.has(m.primary_product_id))
      return [];
    return [{ entry, axis: m.axis, product: m.primary_product_id, purpose: m.purpose }];
  });
  const axes = new Map(
    rows
      .filter((r) => r.product === selected || r.entry.product_ids.includes(selected))
      .map((r) => [r.axis.key, r.axis.title]),
  );
  if (!axes.size) return null;
  return (
    <>
      <Button aria-label="生产能力" icon={<TableOutlined />} onClick={() => setOpen(true)}>
        生产能力
      </Button>
      <Modal
        open={open}
        title="生产能力"
        centered
        width={920}
        onCancel={() => setOpen(false)}
        footer={null}
        destroyOnHidden
      >
        <Typography.Paragraph type="secondary">
          点击蓝色对勾，带入所选规格并打开生产配置。横线表示不支持。
        </Typography.Paragraph>
        {[...axes].map(([key, title]) => {
          const order = { PREFERRED: 0, STANDARD: 1, CALIBRATION: 2 };
          const group = rows
            .filter((r) => r.axis.key === key)
            .sort((a, b) => order[a.purpose] - order[b.purpose] || byRoute(a.entry, b.entry));
          const columns = new Map(group.flatMap((r) => r.axis.values.map((v) => [v.value, v.title] as const)));
          return (
            <section key={key} aria-label={title}>
              <Typography.Title level={5}>{title}</Typography.Title>
              <Table<(typeof rows)[number]>
                size="small"
                rowKey={(row) => row.entry.type}
                pagination={false}
                scroll={{ x: "max-content", y: "55vh" }}
                dataSource={group}
                columns={[
                  {
                    title: "生产方式",
                    key: "method",
                    fixed: "start",
                    render: (_, row) => (
                      <Flex vertical gap={4} style={{ maxWidth: "min(40vw, 310px)" }}>
                        <Flex gap="small" align="center" wrap>
                          {row.entry.production_method?.route ? (
                            <Tag color="blue">
                              {row.entry.production_method.route.code} · {row.entry.production_method.route.family}
                            </Tag>
                          ) : null}
                          <Typography.Text strong>{row.entry.title}</Typography.Text>
                          {row.entry.paid ? <Tag color="gold">按需付费</Tag> : null}
                          {row.purpose === "CALIBRATION" ? <Tag>实验</Tag> : null}
                        </Flex>
                        {row.entry.production_method?.route ? <JobTypeKey type={row.entry.type} /> : null}
                      </Flex>
                    ),
                  },
                  {
                    title: "目标产品",
                    key: "product",
                    render: (_, row) => titles.get(row.product),
                  },
                  ...[...columns]
                    .sort((a, b) => a[1].localeCompare(b[1], "zh-CN", { numeric: true }))
                    .map(([value, name]) => ({
                      key: `value-${value}`,
                      title: name,
                      align: "center" as const,
                      width: 98,
                      render: (_: unknown, row: (typeof rows)[number]) =>
                        row.axis.values.some((v) => v.value === value) ? (
                          <Button
                            type="link"
                            icon={<CheckOutlined />}
                            aria-label={`${row.entry.title} · ${name}`}
                            title={`选择 ${name}`}
                            onClick={() => {
                              setOpen(false);
                              choose(row.entry, value);
                            }}
                          />
                        ) : (
                          <Typography.Text type="secondary">—</Typography.Text>
                        ),
                    })),
                ]}
              />
            </section>
          );
        })}
      </Modal>
    </>
  );
}
