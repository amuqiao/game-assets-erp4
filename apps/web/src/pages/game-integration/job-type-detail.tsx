// A Job type's manual in the drawer (ADR-0036 §2 游戏接入「Job 类型说明书」): platform facts, the input field table, the
// failure codes and the raw schemas. Products and child types are links that browse inside the drawer (ADR-0034 §4).
import { Collapse, Descriptions, Flex, Table, Typography } from "antd";
import type { JobType, Product } from "../../api/queries/games.ts";
import { orDash } from "../../components/list-table.tsx";
import { DictTag, StatusTag } from "../../components/status-tag.tsx";
import { JOB_EXECUTION, JOB_KIND, JOB_VISIBILITY, OBJECT_KIND, ORIGIN, REF_KIND } from "../../dicts/index.ts";
import { MARK } from "../../dicts/tone.ts";
import { formatDuration } from "../../lib/format.ts";
import { type SchemaField, schemaFields } from "./schema-fields.ts";

export interface DetailLinks {
  readonly product: (id: string) => void;
  readonly jobType: (type: string) => void;
}

export function JobTypeDetail({
  jobType,
  products,
  links,
}: {
  readonly jobType: JobType;
  readonly products: readonly Product[];
  readonly links: DetailLinks;
}) {
  const productLink = (id: string) => (
    <Typography.Link key={id} onClick={() => links.product(id)}>
      {products.find((product) => product.id === id)?.title ?? id}
    </Typography.Link>
  );
  const { retry } = jobType;
  return (
    <Flex vertical gap="large">
      <Typography.Paragraph style={{ margin: 0 }}>{jobType.description}</Typography.Paragraph>
      <Descriptions
        size="small"
        bordered
        column={2}
        items={[
          {
            key: "type",
            label: "类型键",
            children: (
              <Typography.Text code copyable>
                {jobType.type}
              </Typography.Text>
            ),
          },
          { key: "origin", label: "来源", children: <DictTag dict={ORIGIN} value={jobType.origin} /> },
          { key: "kind", label: "种类", children: <DictTag dict={JOB_KIND} value={jobType.kind} /> },
          { key: "execution", label: "执行方式", children: <DictTag dict={JOB_EXECUTION} value={jobType.execution} /> },
          {
            key: "visibility",
            label: "可见性",
            children: <DictTag dict={JOB_VISIBILITY} value={jobType.visibility} />,
          },
          { key: "queue", label: "队列", children: <Typography.Text code>{jobType.queue}</Typography.Text> },
          {
            key: "output",
            label: "产出",
            children: jobType.product_ids.length ? (
              <Flex gap="small" wrap>
                {jobType.product_ids.map(productLink)}
              </Flex>
            ) : (
              "—"
            ),
          },
          {
            key: "inputs",
            label: "输入",
            children: orDash(
              jobType.inputs.length === 0 ? null : (
                <Flex gap="small" wrap>
                  {jobType.inputs.map((input) => productLink(input.product_id))}
                </Flex>
              ),
            ),
          },
          {
            key: "timeout",
            label: "超时",
            children: jobType.timeout_ms === null ? "—" : formatDuration(jobType.timeout_ms),
          },
          {
            key: "retry",
            label: "自动重试",
            children:
              retry === null
                ? "—"
                : `最多 ${retry.max} 次，间隔 ${formatDuration(retry.backoff_ms)}（${retry.on.join("、")}）`,
          },
          { key: "max-items", label: "单次件数上限", children: orDash(jobType.max_items) },
          { key: "paid", label: "费用", children: jobType.paid ? <StatusTag tone={MARK}>付费</StatusTag> : "免费" },
          {
            key: "target",
            label: "作用对象",
            children: jobType.target_kind === null ? "—" : <DictTag dict={OBJECT_KIND} value={jobType.target_kind} />,
          },
          {
            key: "children",
            label: "子 Job 类型",
            children: orDash(
              jobType.child_types.length === 0 ? null : (
                <Flex gap="small" wrap>
                  {jobType.child_types.map((type) => (
                    <Typography.Link key={type} onClick={() => links.jobType(type)}>
                      {type}
                    </Typography.Link>
                  ))}
                </Flex>
              ),
            ),
          },
        ]}
      />
      <section>
        <Typography.Title level={5}>入参</Typography.Title>
        <Table<SchemaField>
          size="small"
          pagination={false}
          rowKey="name"
          dataSource={schemaFields(jobType.params_schema)}
          locale={{ emptyText: "没有入参" }}
          columns={[
            {
              key: "name",
              title: "字段",
              render: (_, field) => (
                <Flex vertical>
                  <Typography.Text code>{field.name}</Typography.Text>
                  {field.title === null ? null : <Typography.Text type="secondary">{field.title}</Typography.Text>}
                </Flex>
              ),
            },
            { key: "type", title: "类型", dataIndex: "type", onCell: () => ({ style: { whiteSpace: "nowrap" } }) },
            {
              key: "required",
              title: "必填",
              render: (_, field) => (field.required ? <StatusTag tone={MARK}>必填输入</StatusTag> : "可选"),
            },
            { key: "constraints", title: "约束", render: (_, field) => orDash(field.constraints) },
            {
              key: "description",
              title: "说明",
              render: (_, field) => {
                const ref = field.ref === null ? undefined : REF_KIND[field.ref];
                return (
                  <Flex gap="small" wrap>
                    {ref ? <StatusTag tone={ref.tone}>{ref.title}</StatusTag> : null}
                    {orDash(field.description)}
                  </Flex>
                );
              },
            },
          ]}
        />
      </section>
      <section>
        <Typography.Title level={5}>失败码</Typography.Title>
        {jobType.error_codes.length === 0 ? (
          <Typography.Text type="secondary">没有声明失败码</Typography.Text>
        ) : (
          <Flex gap="small" wrap>
            {jobType.error_codes.map((code) => (
              <Typography.Text key={code} code>
                {code}
              </Typography.Text>
            ))}
          </Flex>
        )}
      </section>
      <Collapse
        size="small"
        items={[
          {
            key: "params",
            label: "入参 schema（JSON Schema）",
            children: <SchemaJson schema={jobType.params_schema} />,
          },
          {
            key: "result",
            label: "结果 schema（JSON Schema）",
            children: <SchemaJson schema={jobType.result_schema} />,
          },
        ]}
      />
    </Flex>
  );
}

function SchemaJson({ schema }: { readonly schema: JobType["params_schema"] }) {
  return (
    <pre style={{ margin: 0, fontSize: 12, whiteSpace: "pre-wrap", wordBreak: "break-all" }}>
      {JSON.stringify(schema, null, 2)}
    </pre>
  );
}
