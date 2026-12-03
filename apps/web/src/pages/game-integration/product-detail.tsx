// A product in the drawer: its attribute declarations (G2), its source roles and the Job types that make or consume
// it (worked out from the whole `/job-types` list, ADR-0040 §2.1). Links browse inside the drawer (ADR-0034 §4).
import { Descriptions, Flex, Table, Typography } from "antd";
import type { AttributeDeclaration, JobType, Product } from "../../api/queries/games.ts";
import { orDash } from "../../components/list-table.tsx";
import { DictTag, StatusTag } from "../../components/status-tag.tsx";
import { ATTRIBUTE_ITEM_TYPE, ATTRIBUTE_SOURCE, ATTRIBUTE_TYPE } from "../../dicts/index.ts";
import { MARK } from "../../dicts/tone.ts";
import { attributeRange } from "../../lib/attribute-number.ts";
import { formatAbsolute, formatRange } from "../../lib/format.ts";
import type { DetailLinks } from "./job-type-detail.tsx";

function constraintsOf(attribute: AttributeDeclaration): string | null {
  const { min, max, min_length, max_length, min_items, max_items } = attribute.constraints;
  const parts = [
    attributeRange(attribute, min, max),
    formatRange(min_length, max_length, "字"),
    formatRange(min_items, max_items, "项"),
  ].filter((part) => part !== null);
  return parts.length > 0 ? parts.join("，") : null;
}

export function ProductDetail({
  product,
  jobTypes,
  products,
  links,
}: {
  readonly product: Product;
  readonly jobTypes: readonly JobType[];
  readonly products: readonly Product[];
  readonly links: DetailLinks;
}) {
  const jobLinks = (list: readonly JobType[]) =>
    orDash(
      list.length === 0 ? null : (
        <Flex gap="small" wrap>
          {list.map((jobType) => (
            <Typography.Link key={jobType.type} onClick={() => links.jobType(jobType.type)}>
              {jobType.title}
            </Typography.Link>
          ))}
        </Flex>
      ),
    );
  return (
    <Flex vertical gap="large">
      {product.description === null ? null : (
        <Typography.Paragraph style={{ margin: 0 }}>{product.description}</Typography.Paragraph>
      )}
      <Descriptions
        size="small"
        bordered
        column={2}
        items={[
          {
            key: "id",
            label: "产品键",
            children: (
              <Typography.Text code copyable>
                {product.id}
              </Typography.Text>
            ),
          },
          {
            key: "title-attribute",
            label: "名称取自",
            children:
              product.attributes.find((a) => a.name === product.title_attribute)?.title ?? product.title_attribute,
          },
          { key: "content", label: "原件类型", children: product.media.content.join("、") },
          { key: "report", label: "报告类型", children: orDash(product.media.report?.join("、")) },
          {
            key: "made-by",
            label: "产出它的 Job",
            children: jobLinks(jobTypes.filter((j) => j.product_id === product.id)),
          },
          {
            key: "used-by",
            label: "用它作输入",
            children: jobLinks(jobTypes.filter((j) => j.inputs.some((input) => input.product_id === product.id))),
          },
          {
            key: "deactivated",
            label: "停用时间",
            children: product.deactivated_at === null ? "—" : formatAbsolute(product.deactivated_at),
          },
        ]}
      />
      <section>
        <Typography.Title level={5}>属性</Typography.Title>
        <Table<AttributeDeclaration>
          size="small"
          pagination={false}
          rowKey="name"
          dataSource={product.attributes}
          columns={[
            {
              key: "title",
              title: "属性",
              render: (_, attribute) => (
                <Flex vertical>
                  <Flex gap={4} align="center">
                    <Typography.Text strong>{attribute.title}</Typography.Text>
                    {attribute.key ? <StatusTag tone={MARK}>关键</StatusTag> : null}
                  </Flex>
                  <Typography.Text type="secondary" code>
                    {attribute.name}
                  </Typography.Text>
                </Flex>
              ),
            },
            {
              key: "type",
              title: "类型",
              render: (_, attribute) => (
                <Flex gap={4}>
                  <DictTag dict={ATTRIBUTE_TYPE} value={attribute.type} />
                  {attribute.item_type === null ? null : (
                    <DictTag dict={ATTRIBUTE_ITEM_TYPE} value={attribute.item_type} />
                  )}
                </Flex>
              ),
            },
            { key: "required", title: "必填", render: (_, attribute) => (attribute.required ? "必填" : "可选") },
            {
              key: "source",
              title: "来源",
              render: (_, attribute) => <DictTag dict={ATTRIBUTE_SOURCE} value={attribute.source} />,
            },
            { key: "unit", title: "单位", render: (_, attribute) => orDash(attribute.unit) },
            {
              key: "values",
              title: "约束 / 取值",
              render: (_, attribute) =>
                attribute.enum_values === null ? (
                  orDash(constraintsOf(attribute))
                ) : (
                  <Flex gap={4} wrap>
                    {attribute.enum_values.map((value, index) => (
                      <StatusTag key={value.value} tone={{ kind: "enum", index }}>
                        {value.title}
                      </StatusTag>
                    ))}
                  </Flex>
                ),
            },
            { key: "description", title: "说明", render: (_, attribute) => orDash(attribute.description) },
          ]}
        />
      </section>
      {product.sources.length === 0 ? null : (
        <section>
          <Typography.Title level={5}>来源角色</Typography.Title>
          <Descriptions
            size="small"
            bordered
            column={1}
            items={product.sources.map((source) => ({
              key: source.role,
              label: source.title,
              children: (
                <Flex gap="small" align="center">
                  <Typography.Link onClick={() => links.product(source.product_id)}>
                    {products.find((p) => p.id === source.product_id)?.title ?? source.product_id}
                  </Typography.Link>
                  <Typography.Text type="secondary">
                    {source.required ? "必需" : "可选"}
                    {source.many === null ? "" : `，${source.many.min}–${source.many.max} 件`}
                  </Typography.Text>
                </Flex>
              ),
            }))}
          />
        </section>
      )}
    </Flex>
  );
}
