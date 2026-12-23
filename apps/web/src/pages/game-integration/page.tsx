// 游戏接入（ADR-0036 §2，列表页）：头部是游戏与各类注册数量，每类注册数据一个页签（G3 的 Job 类型、G2 的产品），整表
// 本地分页；点行在详情抽屉打开说明书（`open=job-type:<type>` / `open=product:<id>`）。头部还列出游戏在平台之外登记的
// 分配算子（G6）与导出器（G7）数。第三个页签列出游戏的配置问题（Y2，读时算出）及其涉及的对象：产品的档位阶梯与定时
// 生产链接到各自的管理页，Job 类型在本页抽屉打开。
import { getRouteApi, Link } from "@tanstack/react-router";
import { Alert, Empty, Result, Skeleton, Typography } from "antd";
import type { ReactNode } from "react";
import { errorTitle } from "../../api/client.ts";
import { useAllocators, useExporters } from "../../api/queries/albums.ts";
import { type ConfigIssue, useConfigIssues } from "../../api/queries/config-issues.ts";
import { type JobType, type Product, useGames, useJobTypes, useProducts } from "../../api/queries/games.ts";
import { DetailDrawer, useDrawerHistory } from "../../components/detail-drawer.tsx";
import { type ListColumn, ListTable, orDash } from "../../components/list-table.tsx";
import { PageContainer } from "../../components/page-container.tsx";
import { DictTag, StatusTag } from "../../components/status-tag.tsx";
import { JOB_EXECUTION, JOB_KIND, JOB_VISIBILITY, OBJECT_KIND, ORIGIN } from "../../dicts/index.ts";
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
  const issues = useConfigIssues(gameId);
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
    {
      key: "title",
      title: "名称",
      nowrap: true,
      render: (_, row) => <Typography.Text strong>{row.title}</Typography.Text>,
    },
    {
      key: "type",
      title: "类型键",
      responsive: ["xxl"],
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
    {
      key: "output",
      title: "产出",
      nowrap: true,
      render: (_, row) => orDash(row.product_ids.length ? row.product_ids.map(productTitle).join("、") : null),
    },
    {
      key: "timeout",
      title: "超时",
      nowrap: true,
      align: "right",
      render: (_, row) => (row.timeout_ms === null ? "—" : formatDuration(row.timeout_ms)),
    },
  ];
  const productColumns: ListColumn<Product>[] = [
    {
      key: "title",
      title: "名称",
      nowrap: true,
      render: (_, row) => <Typography.Text strong>{row.title}</Typography.Text>,
    },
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
        row.pending === null ? (
          <StatusTag tone={{ kind: "settled", dot: "success" }}>启用</StatusTag>
        ) : (
          <StatusTag tone={{ kind: "settled", dot: "default" }}>待确认</StatusTag>
        ),
    },
    {
      key: "description",
      title: "说明",
      render: (_, row) => <Typography.Text type="secondary">{orDash(row.description)}</Typography.Text>,
    },
  ];

  /** 配置问题涉及的对象：能管理的链接到管理它的地方，其余只显示文字。 */
  const issueObject = (object: NonNullable<ConfigIssue["object"]>): ReactNode => {
    const name = `${OBJECT_KIND[object.kind].title}「${object.name}」`;
    const stop = { onClick: (event: { stopPropagation: () => void }) => event.stopPropagation() };
    if (object.kind === "GRADE_LADDER" || object.kind === "PRODUCT")
      return (
        <Link to="/games/$gameId/products" params={{ gameId }} search={{ open: `product:${object.id}` }} {...stop}>
          {name}
        </Link>
      );
    if (object.kind === "SCHEDULE")
      return (
        <Link to="/games/$gameId/schedules" params={{ gameId }} search={{ open: `schedule:${object.id}` }} {...stop}>
          {name}
        </Link>
      );
    if (object.kind === "JOB_TYPE")
      return (
        <Typography.Link
          onClick={(event) => {
            event.stopPropagation();
            drawer.openFromList(`job-type:${object.id}`);
          }}
        >
          {name}
        </Typography.Link>
      );
    return name;
  };
  const issueColumns: ListColumn<ConfigIssue>[] = [
    { key: "title", title: "问题", render: (_, row) => <Typography.Text strong>{row.title}</Typography.Text> },
    {
      key: "object",
      title: "涉及",
      render: (_, row) => (row.object === null ? "—" : issueObject(row.object)),
    },
    {
      key: "detail",
      title: "说明",
      render: (_, row) => <Typography.Text type="secondary">{orDash(row.detail)}</Typography.Text>,
    },
    {
      key: "code",
      title: "代码",
      nowrap: true,
      render: (_, row) => <Typography.Text code>{row.code}</Typography.Text>,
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
      surface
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
        { key: "config-issues", label: `配置问题 ${issues.data?.total ?? ""}` },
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
      ) : tab === "config-issues" ? (
        issues.isError ? (
          <Alert type="error" showIcon title={errorTitle(issues.error)} />
        ) : issues.data?.total === 0 ? (
          <Empty description="没有配置问题" />
        ) : (
          <ListTable
            dataSource={issues.data?.items ?? []}
            total={issues.data?.total ?? 0}
            loading={issues.isPending}
            columns={issueColumns}
            rowKey={(row) => `${row.code}:${row.object?.kind ?? ""}:${row.object?.id ?? ""}`}
            widthKey={`${gameId}:config-issues`}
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
