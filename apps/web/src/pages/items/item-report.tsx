// 件的报告（ADR-0034 §8，ADR-0023 §2）：件详情里的报告（结论 + 各步原地展开），以及报告整页
// `/games/$gameId/items/$itemId/report?step=<n>`（各步展开、锚点跳步，顶部一行写产出它的 Job）。
import { ExpandOutlined } from "@ant-design/icons";
import type { components } from "@erp4/api-types";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { Alert, Breadcrumb, Button, Card, Flex, Result, Skeleton, Typography, theme } from "antd";
import { ApiError, errorTitle } from "../../api/client.ts";
import { useJobTypes, useProducts } from "../../api/queries/games.ts";
import { type Item, useItem, useItemReport } from "../../api/queries/items.ts";
import { useJob } from "../../api/queries/jobs.ts";
import { AttributeValueView } from "../../components/item/attribute-column.tsx";
import { PageContainer } from "../../components/page-container.tsx";
import { ReportAccordion } from "../../components/report/report-accordion.tsx";
import { ReportGame } from "../../components/report/report-images.tsx";
import { ReportView } from "../../components/report/report-view.tsx";
import { DictTag } from "../../components/status-tag.tsx";
import { JOB_STATE } from "../../dicts/index.ts";
import { formatElapsed } from "../../lib/format.ts";

type Product = components["schemas"]["Product"];

/** 件详情的抽屉宽度：报告的图与表不横向滚动（ADR-0034 §8）。 */
export const ITEM_DRAWER_WIDTH = 840;

/** 关键属性条：产品声明里 `key` 的属性横排（标签在上、值在下），每格最小宽 96，放不下折行（ADR-0034 §8）。 */
export function KeyAttributes({ item, product }: { readonly item: Item; readonly product: Product | undefined }) {
  const { token } = theme.useToken();
  // 没填的可选关键属性（如音乐的 BPM、调性）不占格；必填的缺了照常显示破折号。
  const keys = (product?.attributes ?? []).filter(
    (attribute) =>
      attribute.name !== product?.title_attribute &&
      attribute.key &&
      (attribute.required || item.attributes[attribute.name] !== undefined),
  );
  if (keys.length === 0) return null;
  return (
    <Flex
      wrap
      role="list"
      aria-label="关键属性"
      style={{
        border: `1px solid ${token.colorBorderSecondary}`,
        borderRadius: token.borderRadiusLG,
        background: token.colorFillQuaternary,
      }}
    >
      {keys.map((attribute, index) => (
        <Flex
          key={attribute.name}
          role="listitem"
          vertical
          gap={2}
          style={{
            flex: "1 0 96px",
            padding: `${token.paddingXS}px ${token.paddingSM}px`,
            borderInlineStart: index === 0 ? undefined : `1px solid ${token.colorBorderSecondary}`,
          }}
        >
          <Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM }}>
            {attribute.title}
          </Typography.Text>
          <Typography.Text strong style={{ fontSize: token.fontSizeLG }}>
            <AttributeValueView attribute={attribute} value={item.attributes[attribute.name]} />
          </Typography.Text>
        </Flex>
      ))}
    </Flex>
  );
}

/** 读报告：结构化报告交给 `render`，纯文本原样显示。 */
function ReportLoader({
  gameId,
  item,
  render,
}: {
  readonly gameId: string;
  readonly item: Item;
  readonly render: (document: Parameters<typeof ReportView>[0]["document"]) => React.ReactNode;
}) {
  const report = useItemReport(gameId, item.id, item.report?.media_type ?? null);
  if (report.isPending) return <Skeleton active paragraph={{ rows: 3 }} />;
  if (report.isError) return <Alert type="error" showIcon title={errorTitle(report.error)} />;
  if (report.data.kind === "document")
    return <ReportGame.Provider value={gameId}>{render(report.data.document)}</ReportGame.Provider>;
  return <Typography.Paragraph style={{ whiteSpace: "pre-wrap" }}>{report.data.text}</Typography.Paragraph>;
}

/** 件详情里的报告：结论 + 各步原地展开；右上「整页」进报告整页（宽屏看图、分享链接）。 */
export function ItemReport({ gameId, item }: { readonly gameId: string; readonly item: Item }) {
  const navigate = useNavigate();
  return (
    <ReportLoader
      gameId={gameId}
      item={item}
      render={(document) => (
        <ReportAccordion
          document={document}
          extra={
            <Button
              size="small"
              icon={<ExpandOutlined />}
              onClick={() =>
                void navigate({ to: "/games/$gameId/items/$itemId/report", params: { gameId, itemId: item.id } })
              }
            >
              整页
            </Button>
          }
        />
      )}
    />
  );
}

/** 报告整页顶部一行：由「Job 类型名」产出 · 状态 · 用时；点类型名到 Job。 */
function ProducerLine({
  gameId,
  item,
  onJob,
}: {
  readonly gameId: string;
  readonly item: Item;
  readonly onJob: (jobId: string) => void;
}) {
  const job = useJob(gameId, item.producer_job_id ?? undefined);
  const types = useJobTypes(gameId);
  if (item.producer_job_id === null) return <Typography.Text type="secondary">导入或手工创建</Typography.Text>;
  if (job.data === undefined) return null;
  const data = job.data;
  const title = types.data?.items.find((t) => t.type === data.type)?.title ?? data.type;
  const elapsed = formatElapsed(data.started_at, data.finished_at);
  return (
    <Flex gap="small" align="center" wrap>
      <Typography.Text type="secondary">
        由「<Typography.Link onClick={() => onJob(data.id)}>{title}</Typography.Link>
        」产出
      </Typography.Text>
      <DictTag dict={JOB_STATE} value={data.state} />
      {elapsed === null ? null : <Typography.Text type="secondary">用时 {elapsed}</Typography.Text>}
    </Flex>
  );
}

function ItemReportBody({
  gameId,
  item,
  step,
  onJob,
}: {
  readonly gameId: string;
  readonly item: Item;
  readonly step: number | undefined;
  readonly onJob: (jobId: string) => void;
}) {
  const products = useProducts(gameId);
  if (item.report === null) return <Result status="404" title="这件没有报告" />;
  return (
    <Flex vertical gap="middle">
      <ProducerLine gameId={gameId} item={item} onJob={onJob} />
      {/* 报告整页可单独打开或分享：带上关键属性，读报告时不必回件详情查规模。 */}
      <KeyAttributes item={item} product={products.data?.items.find((p) => p.id === item.product_id)} />
      <Card size="small">
        <ReportLoader
          gameId={gameId}
          item={item}
          render={(document) => <ReportView document={document} {...(step === undefined ? {} : { focus: step })} />}
        />
      </Card>
    </Flex>
  );
}

function loadFailure(error: unknown) {
  return error instanceof ApiError && error.status === 404 ? (
    <Result status="404" title="没有这件" subTitle={error.title} />
  ) : (
    <Alert type="error" showIcon title={errorTitle(error)} />
  );
}

const route = getRouteApi("/games/$gameId/items/$itemId/report");

/** 报告整页：面包屑 素材库 / <件名> / 报告；Job 链接进 Job 整页。 */
export function ItemReportPage() {
  const { gameId, itemId } = route.useParams();
  const { step } = route.useSearch();
  const navigate = route.useNavigate();
  const item = useItem(gameId, itemId);
  const products = useProducts(gameId);
  if (item.isPending) return <Skeleton active style={{ padding: 16 }} paragraph={{ rows: 10 }} />;
  if (item.isError) return <div style={{ margin: 16 }}>{loadFailure(item.error)}</div>;
  const product = products.data?.items.find((p) => p.id === item.data.product_id);
  return (
    <PageContainer
      breadcrumb={
        <Breadcrumb
          items={[
            {
              key: "items",
              title: (
                <Link to="/games/$gameId/items" params={{ gameId }}>
                  素材库
                </Link>
              ),
            },
            {
              key: "item",
              title: (
                <Link to="/games/$gameId/items/$itemId" params={{ gameId, itemId }}>
                  {product === undefined ? item.data.title : `${product.title} · ${item.data.title}`}
                </Link>
              ),
            },
            { key: "report", title: "报告" },
          ]}
        />
      }
      title={`报告 · ${item.data.title}`}
    >
      <div style={{ maxWidth: 960 }}>
        <ItemReportBody
          gameId={gameId}
          item={item.data}
          step={step}
          onJob={(jobId) => void navigate({ to: "/games/$gameId/jobs/$jobId", params: { gameId, jobId } })}
        />
      </div>
    </PageContainer>
  );
}
