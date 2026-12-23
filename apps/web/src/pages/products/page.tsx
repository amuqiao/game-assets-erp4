// 产品与档位 (ADR-0036 §2, list template, can show cards): the game's products (G2, registry data: one whole list,
// filtered and paged locally) with their item counts (`items:count` by product, one request); a row or a card opens the
// product in the detail drawer — attributes, source roles, the read-only grade ladder and the count of every grade;
// j / k and ↑ / ↓ move through the rows (ADR-0034 §5).
import { getRouteApi } from "@tanstack/react-router";
import { Alert, Flex, Result, Typography } from "antd";
import { useState } from "react";
import { errorTitle } from "../../api/client.ts";
import { type Product, useProducts } from "../../api/queries/games.ts";
import { useItemCounts } from "../../api/queries/items.ts";
import { DetailDrawer, useDrawerHistory } from "../../components/detail-drawer.tsx";
import { ItemThumb, ProductIcon } from "../../components/item/item-thumb.tsx";
import { CardGrid } from "../../components/list/card-grid.tsx";
import { Toolbar } from "../../components/list/toolbar.tsx";
import { useRowCursor } from "../../components/list/use-row-cursor.ts";
import { type ListColumn, ListTable, orDash } from "../../components/list-table.tsx";
import { PageContainer } from "../../components/page-container.tsx";
import { StatusTag } from "../../components/status-tag.tsx";
import { formatNumber } from "../../lib/format.ts";
import { PlanPanel } from "./plan-panel.tsx";
import { ProductDetail } from "./product-detail.tsx";
import type { ProductsSearch } from "./search.ts";

const route = getRouteApi("/games/$gameId/products");

const LOCAL_PAGE_SIZE = 50;

function ProductState({ product }: { readonly product: Product }) {
  return product.pending === null ? (
    <StatusTag tone={{ kind: "settled", dot: "success" }}>启用</StatusTag>
  ) : (
    <StatusTag tone={{ kind: "settled", dot: "default" }}>待确认</StatusTag>
  );
}

export function ProductsPage() {
  const { gameId } = route.useParams();
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const products = useProducts(gameId);
  const counts = useItemCounts(gameId, { group_by: "PRODUCT" });
  const [cardPage, setCardPage] = useState(1);
  const set = (patch: Partial<ProductsSearch>) => void navigate({ search: (prev) => ({ ...prev, ...patch }) });
  const drawer = useDrawerHistory(
    search.open !== undefined,
    (next, options) =>
      void navigate({
        search: (prev) => ({ ...prev, open: next as ProductsSearch["open"] }),
        replace: options.replace,
        state: options.drawer === undefined ? {} : { drawer: options.drawer },
      }),
  );
  const list = products.data?.items ?? [];
  const openId = search.open?.slice("product:".length);
  const view = search.view ?? "table";
  // The rows shown: the card page, or the whole list (the table pages it locally by 50; a game has fewer products).
  const shown = view === "card" ? list.slice((cardPage - 1) * LOCAL_PAGE_SIZE, cardPage * LOCAL_PAGE_SIZE) : list;
  const cursor = useRowCursor({
    keys: shown.map((row) => row.id),
    drawerOpen: search.open !== undefined,
    openKey: openId,
    onOpen: (id) => drawer.openFromList(`product:${id}`),
  });
  if (products.isError)
    return <Alert type="error" showIcon title={errorTitle(products.error)} style={{ margin: 16 }} />;

  const count = (id: string) => counts.data?.groups.find((g) => g.key === id)?.count ?? (counts.data ? 0 : undefined);
  const openProduct = list.find((p) => p.id === openId);
  const columns: ListColumn<Product>[] = [
    {
      key: "title",
      title: "名称",
      nowrap: true,
      render: (_, row) => (
        <Flex gap={6} align="center">
          <ProductIcon product={row} />
          <Typography.Text strong>{row.title}</Typography.Text>
        </Flex>
      ),
    },
    {
      key: "count",
      title: "件数",
      nowrap: true,
      align: "right",
      render: (_, row) => orDash(count(row.id) === undefined ? null : `${formatNumber(count(row.id) ?? 0)} 件`),
    },
    {
      key: "attributes",
      title: "属性",
      nowrap: true,
      align: "right",
      render: (_, row) => `${row.attributes.length} 个`,
    },
    {
      key: "sources",
      title: "来源角色",
      minWidth: 145,
      render: (_, row) => orDash(row.sources.map((source) => source.title).join("、")),
    },
    { key: "state", title: "状态", nowrap: true, render: (_, row) => <ProductState product={row} /> },
    {
      key: "description",
      title: "说明",
      render: (_, row) => (
        <Typography.Paragraph style={{ margin: 0 }} type="secondary" ellipsis={{ rows: 2, tooltip: row.description }}>
          {orDash(row.description)}
        </Typography.Paragraph>
      ),
    },
  ];
  return (
    <PageContainer surface title="产品">
      <Flex vertical gap="small">
        <PlanPanel gameId={gameId} products={list} />
        <Toolbar view={{ value: view, onChange: (next) => set({ view: next === "table" ? undefined : next }) }} />
        {view === "card" ? (
          <CardGrid<Product>
            dataSource={shown}
            total={list.length}
            loading={products.isPending}
            rowKey={(row) => row.id}
            cover={(row) => <ItemThumb gameId={gameId} thumbnail={null} product={row} alt={row.title} size="cover" />}
            title={(row) =>
              `${row.title}${count(row.id) === undefined ? "" : ` · ${formatNumber(count(row.id) ?? 0)} 件`}`
            }
            status={(row) => <ProductState product={row} />}
            onOpen={(row) => drawer.openFromList(`product:${row.id}`)}
            activeKey={cursor}
            page={{ current: cardPage, pageSize: LOCAL_PAGE_SIZE, onChange: setCardPage }}
          />
        ) : (
          <ListTable<Product>
            dataSource={list}
            total={list.length}
            loading={products.isPending}
            columns={columns}
            rowKey={(row) => row.id}
            widthKey={`${gameId}:products-and-grades`}
            onRowClick={(row) => drawer.openFromList(`product:${row.id}`)}
            activeRowKey={cursor}
          />
        )}
      </Flex>
      <DetailDrawer open={search.open !== undefined} title={openProduct?.title ?? "产品"} history={drawer}>
        {openId === undefined || products.data === undefined ? null : openProduct ? (
          <ProductDetail gameId={gameId} product={openProduct} products={list} />
        ) : (
          <Result status="404" title={`没有产品「${openId}」`} />
        )}
      </DetailDrawer>
    </PageContainer>
  );
}
