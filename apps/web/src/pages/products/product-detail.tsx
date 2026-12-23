// 产品与档位抽屉里的产品（ADR-0036 §2 产品详情）：属性声明、来源角色与档位阶梯（L2）——每档的条件组用中文描述（组间
// 「或」、组内「且」，ADR-0023 §4）——以及各档件数（`items:count` 按档位）。「编辑」（按 `actions.save`）把阶梯切换成
// 编辑器（`ladder-editor.tsx`：L3 保存、L5 试算）；「回到默认」（按 `actions.reset`）是 L4。运行时阶梯因代码变化失效时，
// 显示它的配置问题（Y2 `GRADE_LADDER_INVALID`：件为待判定）。
import { Link } from "@tanstack/react-router";
import { Alert, App, Button, Card, Descriptions, Flex, Popconfirm, Skeleton, Table, Tooltip, Typography } from "antd";
import { type ReactNode, useState } from "react";
import { errorTitle } from "../../api/client.ts";
import { useConfigIssues } from "../../api/queries/config-issues.ts";
import type { AttributeDeclaration, Product } from "../../api/queries/games.ts";
import { isStaleLadder, useLadderHead, useResetLadder } from "../../api/queries/grade-ladders.ts";
import { type GradeLadder, useItemCounts } from "../../api/queries/items.ts";
import { DictTag, StatusTag } from "../../components/status-tag.tsx";
import { ATTRIBUTE_SOURCE, ATTRIBUTE_TYPE, GRADE_LADDER_SOURCE, RESERVED_GRADES } from "../../dicts/index.ts";
import { MARK } from "../../dicts/tone.ts";
import { attributeRange } from "../../lib/attribute-number.ts";
import { type ConditionField, conditionFields, describeCondition } from "../../lib/conditions.ts";
import { formatNumber, formatRange } from "../../lib/format.ts";
import { ChangeHistory } from "./change-history.tsx";
import { LadderEditor } from "./ladder-editor.tsx";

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
    attributeRange(attribute, min, max),
    formatRange(min_length, max_length, "字"),
    formatRange(min_items, max_items, "项"),
  ].filter((part) => part !== null);
  return parts.length > 0 ? parts.join("，") : null;
};

/** A grade's rule in words: 「稀有度 是 稀有 且 攻击 ≥ 15」 或 「…」. */
export const describeGrade = (groups: GradeLadder["grades"][number]["groups"], fields: readonly ConditionField[]) =>
  groups.map((group) => group.map((condition) => describeCondition(condition, fields)).join(" 且 "));

function ProductLadder(props: {
  readonly gameId: string;
  readonly product: Product;
  readonly products: readonly Product[];
}) {
  const head = useLadderHead(props.gameId, props.product.id);
  if (head.data?.ladder.source === "NONE") return null;
  return (
    <Section title="档位阶梯">
      <Ladder {...props} />
    </Section>
  );
}

function Ladder({
  gameId,
  product,
  products,
}: {
  readonly gameId: string;
  readonly product: Product;
  readonly products: readonly Product[];
}) {
  const { message } = App.useApp();
  const head = useLadderHead(gameId, product.id);
  const counts = useItemCounts(gameId, { group_by: "GRADE", product_id: product.id });
  const issues = useConfigIssues(gameId);
  const reset = useResetLadder(gameId, product.id);
  const [editing, setEditing] = useState(false);
  if (head.isPending) return <Skeleton active paragraph={{ rows: 3 }} />;
  if (head.isError) return <Alert type="error" showIcon title={errorTitle(head.error)} />;
  if (counts.isError) return <Alert type="error" showIcon title={errorTitle(counts.error)} />;
  const fields = conditionFields(product, products);
  const { ladder: data, etag } = head.data;
  if (editing)
    return (
      <LadderEditor
        // 重新加载带来新的 ETag：在重读的阶梯上重开编辑器。
        key={etag}
        gameId={gameId}
        productId={product.id}
        head={head.data}
        fields={fields}
        onReload={() => void head.refetch()}
        onDone={() => setEditing(false)}
      />
    );
  const broken = issues.data?.items.filter(
    (issue) => issue.object?.kind === "GRADE_LADDER" && issue.object.id === product.id,
  );
  const resetLadder = () =>
    reset.mutate(undefined, {
      onSuccess: () => void message.success("已回到代码默认，全部件已重判"),
      onError: (error) => {
        void message.error(isStaleLadder(error) ? "阶梯已被修改，已重新读取" : errorTitle(error));
        if (isStaleLadder(error)) void head.refetch();
      },
    });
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
      {(broken ?? []).map((issue) => (
        <Alert key={issue.code} type="warning" showIcon title={issue.title} description={issue.detail ?? undefined} />
      ))}
      <Flex gap="small" align="center" wrap>
        <DictTag dict={GRADE_LADDER_SOURCE} value={data.source} />
        <Typography.Text type="secondary" style={{ flex: 1 }}>
          从上到下判定，件取第一个满足的档位
        </Typography.Text>
        <Tooltip title={data.actions.reset.allowed ? null : data.actions.reset.reason}>
          <span>
            <Popconfirm
              title="回到代码默认？"
              description="运行时的修改全部丢弃，并按代码默认重判这个产品的全部件。"
              okText="回到默认"
              cancelText="不了"
              disabled={!data.actions.reset.allowed}
              onConfirm={resetLadder}
            >
              <Button size="small" disabled={!data.actions.reset.allowed} loading={reset.isPending}>
                回到默认
              </Button>
            </Popconfirm>
          </span>
        </Tooltip>
        <Tooltip title={data.actions.save.allowed ? null : data.actions.save.reason}>
          <Button size="small" type="primary" disabled={!data.actions.save.allowed} onClick={() => setEditing(true)}>
            编辑
          </Button>
        </Tooltip>
      </Flex>
      {data.grades.length === 0 ? (
        <Typography.Text type="secondary">没有档位：这个产品的件都是「未分级」</Typography.Text>
      ) : (
        data.grades.map((grade, index) => (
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
      <ProductLadder gameId={gameId} product={product} products={products} />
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
      <Section title="变更历史">
        <ChangeHistory gameId={gameId} productId={product.id} />
      </Section>
    </Flex>
  );
}
