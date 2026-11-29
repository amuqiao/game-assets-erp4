// A product in 产品与档位's drawer (ADR-0036 §2 产品详情): its attribute declarations, source roles and grade ladder
// (L2), read-only — each grade's condition groups described in Chinese (groups joined by 「或」, conditions inside a
// group by 「且」, ADR-0023 §4) — with the item count of every grade (`items:count` by grade). Editing, trying out and
// resetting the ladder arrive in M5.
import { Link } from "@tanstack/react-router";
import { Alert, Card, Descriptions, Flex, Skeleton, Table, Typography } from "antd";
import type { ReactNode } from "react";
import { errorTitle } from "../../api/client.ts";
import type { AttributeDeclaration, Product } from "../../api/queries/games.ts";
import { type GradeLadder, useGradeLadder, useItemCounts } from "../../api/queries/items.ts";
import { DictTag, StatusTag } from "../../components/status-tag.tsx";
import { ATTRIBUTE_SOURCE, ATTRIBUTE_TYPE, GRADE_LADDER_SOURCE, RESERVED_GRADES } from "../../dicts/index.ts";
import { MARK } from "../../dicts/tone.ts";
import { type ConditionField, conditionFields, describeCondition } from "../../lib/conditions.ts";
import { formatNumber, formatRange } from "../../lib/format.ts";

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

const constraintsOf = (attribute: AttributeDeclaration): string | null => {
  const { min, max, min_length, max_length, min_items, max_items } = attribute.constraints;
  const parts = [
    formatRange(min, max, attribute.unit ?? ""),
    formatRange(min_length, max_length, "字"),
    formatRange(min_items, max_items, "项"),
  ].filter((part) => part !== null);
  return parts.length > 0 ? parts.join("，") : null;
};

/** A grade's rule in words: 「稀有度 是 稀有 且 攻击 ≥ 15」 或 「…」. */
export const describeGrade = (groups: GradeLadder["grades"][number]["groups"], fields: readonly ConditionField[]) =>
  groups.map((group) => group.map((condition) => describeCondition(condition, fields)).join(" 且 "));

function Ladder({
  gameId,
  product,
  products,
}: {
  readonly gameId: string;
  readonly product: Product;
  readonly products: readonly Product[];
}) {
  const ladder = useGradeLadder(gameId, product.id);
  const counts = useItemCounts(gameId, { group_by: "GRADE", product_id: product.id });
  if (ladder.isPending) return <Skeleton active paragraph={{ rows: 3 }} />;
  if (ladder.isError) return <Alert type="error" showIcon title={errorTitle(ladder.error)} />;
  if (counts.isError) return <Alert type="error" showIcon title={errorTitle(counts.error)} />;
  const fields = conditionFields(product, products);
  const count = (id: string) => counts.data?.groups.find((g) => g.key === id)?.count ?? (counts.data ? 0 : null);
  const countLink = (id: string) => {
    const n = count(id);
    return n === null ? null : (
      <Link to="/games/$gameId/items" params={{ gameId }} search={{ product: product.id, grade: [id] }}>
        {formatNumber(n)} 件
      </Link>
    );
  };
  return (
    <Flex vertical gap="small">
      <Flex gap="small" align="center">
        <DictTag dict={GRADE_LADDER_SOURCE} value={ladder.data.source} />
        <Typography.Text type="secondary">从上到下判定，件取第一个满足的档位</Typography.Text>
      </Flex>
      {ladder.data.grades.length === 0 ? (
        <Typography.Text type="secondary">没有档位：这个产品的件都是「未分级」</Typography.Text>
      ) : (
        ladder.data.grades.map((grade, index) => (
          <Card
            key={grade.id}
            size="small"
            title={
              <Flex gap="small" align="center">
                <Typography.Text type="secondary">{index + 1}</Typography.Text>
                <StatusTag tone={{ kind: "grade", graded: true }}>{grade.title}</StatusTag>
              </Flex>
            }
            extra={countLink(grade.id)}
          >
            <Flex vertical gap={4}>
              {describeGrade(grade.groups, fields).map((text, groupIndex) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: condition groups have no identity besides position
                <Flex key={groupIndex} gap="small" align="baseline">
                  <Typography.Text type="secondary" style={{ width: 32, flex: "none", whiteSpace: "nowrap" }}>
                    {groupIndex === 0 ? "满足" : "或"}
                  </Typography.Text>
                  <Typography.Text>{text}</Typography.Text>
                </Flex>
              ))}
            </Flex>
          </Card>
        ))
      )}
      <Flex gap="large">
        {Object.entries(RESERVED_GRADES).map(([id, entry]) => (
          <Flex key={id} gap={4} align="center">
            <StatusTag tone={entry.tone}>{entry.title}</StatusTag>
            {countLink(id)}
          </Flex>
        ))}
      </Flex>
    </Flex>
  );
}

export function ProductDetail({
  gameId,
  product,
  products,
}: {
  readonly gameId: string;
  readonly product: Product;
  readonly products: readonly Product[];
}) {
  return (
    <Flex vertical gap="large">
      {product.description === null ? null : (
        <Typography.Paragraph style={{ margin: 0 }}>{product.description}</Typography.Paragraph>
      )}
      <Descriptions
        size="small"
        column={2}
        items={[
          { key: "id", label: "产品键", children: <Typography.Text code>{product.id}</Typography.Text> },
          {
            key: "title",
            label: "名称取自",
            children:
              product.attributes.find((a) => a.name === product.title_attribute)?.title ?? product.title_attribute,
          },
          { key: "content", label: "原件类型", children: product.media.content.join("、") },
          { key: "report", label: "报告类型", children: product.media.report?.join("、") ?? "—" },
        ]}
      />
      <Section title="档位阶梯">
        <Ladder gameId={gameId} product={product} products={products} />
      </Section>
      <Section title="属性">
        <Table<AttributeDeclaration>
          size="small"
          pagination={false}
          rowKey="name"
          dataSource={product.attributes}
          columns={[
            {
              key: "title",
              title: "属性",
              render: (_, a) => (
                <Flex gap={4} align="center">
                  <Typography.Text strong>{a.title}</Typography.Text>
                  {a.key ? <StatusTag tone={MARK}>关键</StatusTag> : null}
                </Flex>
              ),
            },
            { key: "type", title: "类型", render: (_, a) => <DictTag dict={ATTRIBUTE_TYPE} value={a.type} /> },
            { key: "source", title: "来源", render: (_, a) => <DictTag dict={ATTRIBUTE_SOURCE} value={a.source} /> },
            {
              key: "values",
              title: "约束 / 取值",
              render: (_, a) =>
                a.enum_values === null
                  ? (constraintsOf(a) ?? "—")
                  : a.enum_values.map((value, index) => (
                      <StatusTag key={value.value} tone={{ kind: "enum", index }}>
                        {value.title}
                      </StatusTag>
                    )),
            },
          ]}
        />
      </Section>
      <Section title="来源角色">
        {product.sources.length === 0 ? (
          <Typography.Text type="secondary">没有来源：这种件不由其他件做成</Typography.Text>
        ) : (
          <Descriptions
            size="small"
            bordered
            column={1}
            items={product.sources.map((source) => ({
              key: source.role,
              label: source.title,
              children: `${products.find((p) => p.id === source.product_id)?.title ?? source.product_id}，${
                source.required ? "必需" : "可选"
              }${source.many === null ? "" : `，${source.many.min}–${source.many.max} 件`}`,
            }))}
          />
        )}
      </Section>
    </Flex>
  );
}
