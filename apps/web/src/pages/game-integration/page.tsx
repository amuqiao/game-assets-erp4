// 游戏接入 (ADR-0036 §2, list template): the game and its registration counts in the header, a tab per registry list
// (Job types from G3, products from G2), each a whole list paged locally; a row opens its manual in the detail drawer
// (`open=job-type:<type>` / `open=product:<id>`). The header also counts the allocators (G6) and exporters (G7) the
// game registers beside the platform's. Presets, players, error codes and configuration problems join the page with
// their endpoints (M2–M5).
import { getRouteApi } from "@tanstack/react-router";
import { Alert, Result, Skeleton, Typography } from "antd";
import { errorTitle } from "../../api/client.ts";
import { useAllocators, useExporters } from "../../api/queries/albums.ts";
import { type JobType, type Product, useGames, useJobTypes, useProducts } from "../../api/queries/games.ts";
import { DetailDrawer, useDrawerHistory } from "../../components/detail-drawer.tsx";
import { type ListColumn, ListTable, orDash } from "../../components/list-table.tsx";
import { PageContainer } from "../../components/page-container.tsx";
import { DictTag, StatusTag } from "../../components/status-tag.tsx";
import { JOB_EXECUTION, JOB_KIND, JOB_VISIBILITY, ORIGIN } from "../../dicts/index.ts";
import { formatDuration } from "../../lib/format.ts";
import { type DetailLinks, JobTypeDetail } from "./job-type-detail.tsx";
import { ProductDetail } from "./product-detail.tsx";
import type { IntegrationTab } from "./search.ts";

const route = getRouteApi("/games/$gameId/integration");

export function GameIntegrationPage() {
  const { gameId } = route.useParams();
  const { tab = "job-types", open } = route.useSearch();
  const navigate = route.useNavigate();
  const game = useGames().data?.items.find((entry) => entry.id === gameId);
  const jobTypes = useJobTypes(gameId);
  const products = useProducts(gameId);
  const allocators = useAllocators(gameId);
  const exporters = useExporters(gameId);
  const drawer = useDrawerHistory(
    open !== undefined,
    (next, options) =>
      void navigate({
        search: (prev) => ({ ...prev, open: next }),
        replace: options.replace,
        state: options.drawer === undefined ? {} : { drawer: options.drawer },
      }),
  );
  const productTitle = (id: string | null) =>
    id === null ? null : (products.data?.items.find((product) => product.id === id)?.title ?? id);

  const jobColumns: ListColumn<JobType>[] = [
    { key: "title", title: "名称", render: (_, row) => <Typography.Text strong>{row.title}</Typography.Text> },
    {
      key: "type",
      title: "类型键",
      nowrap: true,
      render: (_, row) => <Typography.Text code>{row.type}</Typography.Text>,
    },
    { key: "origin", title: "来源", nowrap: true, render: (_, row) => <DictTag dict={ORIGIN} value={row.origin} /> },
    { key: "kind", title: "种类", nowrap: true, render: (_, row) => <DictTag dict={JOB_KIND} value={row.kind} /> },
    {
      key: "execution",
      title: "执行方式",
      nowrap: true,
      render: (_, row) => <DictTag dict={JOB_EXECUTION} value={row.execution} />,
    },
    {
      key: "visibility",
      title: "可见性",
      nowrap: true,
      render: (_, row) => <DictTag dict={JOB_VISIBILITY} value={row.visibility} />,
    },
    { key: "output", title: "产出", render: (_, row) => orDash(productTitle(row.product_id)) },
    {
      key: "timeout",
      title: "超时",
      nowrap: true,
      align: "right",
      render: (_, row) => (row.timeout_ms === null ? "—" : formatDuration(row.timeout_ms)),
    },
    {
      key: "description",
      title: "说明",
      render: (_, row) => <Typography.Text type="secondary">{row.description}</Typography.Text>,
    },
  ];
  const productColumns: ListColumn<Product>[] = [
    { key: "title", title: "名称", render: (_, row) => <Typography.Text strong>{row.title}</Typography.Text> },
    { key: "id", title: "产品键", nowrap: true, render: (_, row) => <Typography.Text code>{row.id}</Typography.Text> },
    {
      key: "attributes",
      title: "属性",
      nowrap: true,
      align: "right",
      render: (_, row) => `${row.attributes.length} 个`,
    },
    { key: "content", title: "原件类型", nowrap: true, render: (_, row) => row.media.content.join("、") },
    {
      key: "state",
      title: "状态",
      nowrap: true,
      render: (_, row) =>
        row.deactivated_at === null ? (
          <StatusTag tone={{ kind: "settled", dot: "success" }}>启用</StatusTag>
        ) : (
          <StatusTag tone={{ kind: "settled", dot: "default" }}>已停用</StatusTag>
        ),
    },
    {
      key: "description",
      title: "说明",
      render: (_, row) => <Typography.Text type="secondary">{orDash(row.description)}</Typography.Text>,
    },
  ];

  const [openKind, openId] = open === undefined ? [undefined, undefined] : splitRef(open);
  const openJobType = openKind === "job-type" ? jobTypes.data?.items.find((j) => j.type === openId) : undefined;
  const openProduct = openKind === "product" ? products.data?.items.find((p) => p.id === openId) : undefined;
  const openName = openJobType?.title ?? openProduct?.title ?? openId ?? "";
  const links: DetailLinks = {
    product: (id) => drawer.openWithin(`product:${id}`, openName),
    jobType: (type) => drawer.openWithin(`job-type:${type}`, openName),
  };
  const loaded = jobTypes.data !== undefined && products.data !== undefined;

  return (
    <PageContainer
      title="游戏接入"
      description={
        game ? (
          <>
            <span>{`${game.title}（${game.id}）· 错误码前缀 ${game.error_prefix}`}</span>
            <span>
              {` · 分配算子 ${registered(allocators.data?.total, allocators.error)}`}
              {` · 导出器 ${registered(exporters.data?.total, exporters.error)}`}
            </span>
          </>
        ) : undefined
      }
      tabs={[
        { key: "job-types", label: `Job 类型 ${jobTypes.data?.total ?? ""}` },
        { key: "products", label: `产品 ${products.data?.total ?? ""}` },
      ]}
      activeTab={tab}
      onTabChange={(key) => void navigate({ search: { tab: key as IntegrationTab } })}
    >
      {tab === "job-types" ? (
        jobTypes.isError ? (
          <Alert type="error" showIcon title={errorTitle(jobTypes.error)} />
        ) : (
          <ListTable
            dataSource={jobTypes.data?.items ?? []}
            total={jobTypes.data?.total ?? 0}
            loading={jobTypes.isPending}
            columns={jobColumns}
            rowKey={(row) => row.type}
            widthKey={`${gameId}:job-types`}
            onRowClick={(row) => drawer.openFromList(`job-type:${row.type}`)}
            activeRowKey={openKind === "job-type" ? openId : undefined}
          />
        )
      ) : products.isError ? (
        <Alert type="error" showIcon title={errorTitle(products.error)} />
      ) : (
        <ListTable
          dataSource={products.data?.items ?? []}
          total={products.data?.total ?? 0}
          loading={products.isPending}
          columns={productColumns}
          rowKey={(row) => row.id}
          widthKey={`${gameId}:products`}
          onRowClick={(row) => drawer.openFromList(`product:${row.id}`)}
          activeRowKey={openKind === "product" ? openId : undefined}
        />
      )}
      <DetailDrawer open={open !== undefined} title={openName} history={drawer}>
        {!loaded ? (
          <Skeleton active />
        ) : openJobType ? (
          <JobTypeDetail jobType={openJobType} products={products.data.items} links={links} />
        ) : openProduct ? (
          <ProductDetail
            product={openProduct}
            jobTypes={jobTypes.data.items}
            products={products.data.items}
            links={links}
          />
        ) : (
          <Result status="404" title={openKind === "product" ? "没有这个产品" : "没有这个 Job 类型"} />
        )}
      </DetailDrawer>
    </PageContainer>
  );
}

/** A registry count for the header: the number, 「…」 while loading, or why it could not be read. */
const registered = (total: number | undefined, error: unknown): string =>
  error ? `读取失败（${errorTitle(error)}）` : total === undefined ? "…" : String(total);

const splitRef = (ref: string): [string, string] => {
  const at = ref.indexOf(":");
  return [ref.slice(0, at), ref.slice(at + 1)];
};
