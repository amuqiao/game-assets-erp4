// An item on its own page, `/games/$gameId/items/$itemId` (ADR-0034 §4): the same detail body as the drawer, under a
// page header with the breadcrumb 素材库 / <产品> / <名称> and the item's actions. A source in the lineage, or the Job
// that made the item, opens its own page (a push, so the browser's back returns here).
import { getRouteApi, Link } from "@tanstack/react-router";
import { Alert, Breadcrumb, Result, Skeleton } from "antd";
import { ApiError, errorTitle } from "../../api/client.ts";
import { useProducts } from "../../api/queries/games.ts";
import { useItem } from "../../api/queries/items.ts";
import { splitRef } from "../../components/detail-drawer.tsx";
import { PageContainer } from "../../components/page-container.tsx";
import { parseReportId } from "../../lib/open-ref.ts";
import { ItemActions, ItemDetail } from "./item-detail.tsx";

const route = getRouteApi("/games/$gameId/items/$itemId");

/** The detail reads as on a wide drawer, not stretched across the page. */
const DETAIL_MAX_WIDTH = 960;

export function ItemPage() {
  const { gameId, itemId } = route.useParams();
  const navigate = route.useNavigate();
  const products = useProducts(gameId);
  const item = useItem(gameId, itemId);
  if (item.isPending || products.isPending) return <Skeleton active style={{ padding: 16 }} paragraph={{ rows: 10 }} />;
  if (products.isError)
    return <Alert type="error" showIcon title={errorTitle(products.error)} style={{ margin: 16 }} />;
  if (item.isError)
    return item.error instanceof ApiError && item.error.status === 404 ? (
      <Result status="404" title="没有这件" subTitle={item.error.title} />
    ) : (
      <Alert type="error" showIcon title={errorTitle(item.error)} style={{ margin: 16 }} />
    );
  const product = products.data.items.find((p) => p.id === item.data.product_id);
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
              key: "product",
              title: (
                <Link to="/games/$gameId/items" params={{ gameId }} search={{ product: item.data.product_id }}>
                  {product?.title ?? item.data.product_id}
                </Link>
              ),
            },
            { key: "item", title: item.data.title },
          ]}
        />
      }
      title={item.data.title}
      extra={<ItemActions gameId={gameId} item={item.data} />}
    >
      <div style={{ maxWidth: DETAIL_MAX_WIDTH }}>
        <ItemDetail
          gameId={gameId}
          item={item.data}
          products={products.data.items}
          open={(ref) => {
            const { kind, id } = splitRef(ref);
            if (kind === "report") {
              const { itemId: reportItem, step } = parseReportId(id);
              return void navigate({
                to: "/games/$gameId/items/$itemId/report",
                params: { gameId, itemId: reportItem },
                search: step === undefined ? {} : { step },
              });
            }
            void (kind === "job"
              ? navigate({ to: "/games/$gameId/jobs/$jobId", params: { gameId, jobId: id } })
              : navigate({ to: "/games/$gameId/items/$itemId", params: { gameId, itemId: id } }));
          }}
        />
      </div>
    </PageContainer>
  );
}
