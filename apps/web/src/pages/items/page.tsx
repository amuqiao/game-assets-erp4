// 素材库 (ADR-0036 §2, list template): a tab per product with its item count (I3 by product), then the toolbar — name
// search, grade filter, attribute conditions, sort, table / card view — the applied-filter chips, and the items of the
// product (I2) as a table (attribute columns from the product's declarations, sortable headers) or as cards. A row or a
// card opens the item in the detail drawer (`open=item:<id>`); sources open inside the same drawer with a way back.
// Rows and cards can be selected across pages: the batch bar compares 2–4 of them, exports their attribute sheet as
// CSV, downloads their originals as a ZIP and deletes them into the recycle bin (one result per item). 「列」 picks the
// attribute columns (the product's summary attributes until the user chooses), kept in this browser; 「常用视图」 keeps
// named filter / sort / view combinations; j / k and ↑ / ↓ move through the rows and Space plays the highlighted audio item (ADR-0034 §5). An `importable` product
// has 「导入」 in the header (ADR-0042 §12), which opens the new item's detail once imported.
import { UploadOutlined } from "@ant-design/icons";
import { getRouteApi } from "@tanstack/react-router";
import { Alert, Button, Empty, Flex, Result, Skeleton, Tooltip, Typography } from "antd";
import { type ReactNode, useState } from "react";
import { errorTitle } from "../../api/client.ts";
import { useProducts } from "../../api/queries/games.ts";
import { type ItemQuery, type ItemRow, useGradeLadder, useItemCounts, useItemSearch } from "../../api/queries/items.ts";
import { useListen } from "../../components/content/audio-listen.tsx";
import { ObjectDrawer, useDrawerHistory } from "../../components/detail-drawer.tsx";
import {
  attributeColumn,
  attributeColumnKey,
  cardKeyAttributes,
  listAttributes,
} from "../../components/item/attribute-column.tsx";
import { GradeTag, hasGradeLadder, ItemThumb, ProductIcon } from "../../components/item/item-thumb.tsx";
import { BatchBar } from "../../components/list/batch-bar.tsx";
import { CardGrid } from "../../components/list/card-grid.tsx";
import { ColumnSetting, useShownColumns } from "../../components/list/column-setting.tsx";
import { FilterChips } from "../../components/list/filter-chips.tsx";
import { SavedViews } from "../../components/list/saved-views.tsx";
import { Toolbar } from "../../components/list/toolbar.tsx";
import { useRowCursor } from "../../components/list/use-row-cursor.ts";
import { useSelection } from "../../components/list/use-selection.ts";
import { type ListColumn, ListTable, type SortOrder } from "../../components/list-table.tsx";
import { PageContainer } from "../../components/page-container.tsx";
import { StatusTag } from "../../components/status-tag.tsx";
import { ITEM_MARKS } from "../../dicts/index.ts";
import { audioCoverOf } from "../../lib/audio.ts";
import { conditionFields } from "../../lib/conditions.ts";
import { formatAbsolute, formatRelative } from "../../lib/format.ts";
import { ItemBatchActions } from "./batch.tsx";
import { ConditionPanel, ConditionToggle, filterChips, GradeFilter, SortSelect } from "./filters.tsx";
import { ImportDialog } from "./import-dialog.tsx";
import { CardPlayButton } from "./play.tsx";
import { DEFAULT_SORT, type ItemsSearch, itemsViewOf, itemsViewSearch, PAGE_SIZE } from "./search.ts";

const route = getRouteApi("/games/$gameId/items");

/** The table header's sort state for a column key, read from the URL. */
function orderOf(search: ItemsSearch, key: string): SortOrder {
  if (search.sort_attribute !== undefined)
    return attributeColumnKey(search.sort_attribute.attribute) === key
      ? search.sort_attribute.order === "ASC"
        ? "ascend"
        : "descend"
      : null;
  const sort = search.sort ?? DEFAULT_SORT;
  if (sort === key) return "ascend";
  return sort === `-${key}` ? "descend" : null;
}

/** A header click as URL state: a fixed sort (`title`, `created_at`) or an attribute (`attr:<name>`). */
function sortPatch(key: string, order: SortOrder): Pick<ItemsSearch, "sort" | "sort_attribute"> {
  if (order === null) return { sort: undefined, sort_attribute: undefined };
  if (key.startsWith("attr:"))
    return { sort: undefined, sort_attribute: { attribute: key.slice(5), order: order === "ascend" ? "ASC" : "DESC" } };
  const sort = `${order === "descend" ? "-" : ""}${key}` as ItemsSearch["sort"];
  return { sort: sort === DEFAULT_SORT ? undefined : sort, sort_attribute: undefined };
}

export function ItemsPage() {
  const { gameId } = route.useParams();
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const [panelOpen, setPanelOpen] = useState(search.conditions !== undefined);
  const [importing, setImporting] = useState(false);
  const products = useProducts(gameId);
  const active = products.data?.items.filter((p) => p.pending === null) ?? [];
  const product = search.product === undefined ? active[0] : products.data?.items.find((p) => p.id === search.product);
  const ladder = useGradeLadder(gameId, product?.id);
  const graded = hasGradeLadder(ladder.data);
  const filters = {
    ...(graded && search.grade ? { grade: search.grade } : {}),
    ...(search.conditions ? { conditions: search.conditions } : {}),
    ...(search.q ? { q: search.q } : {}),
  };
  const query: ItemQuery = {
    product_id: product?.id ?? "",
    ...filters,
    page: search.page ?? 1,
    page_size: PAGE_SIZE,
    sort: [search.sort ?? DEFAULT_SORT],
    ...(search.sort_attribute ? { sort_attribute: search.sort_attribute } : {}),
  };
  const items = useItemSearch(gameId, query, product !== undefined);
  const productCounts = useItemCounts(gameId, { group_by: "PRODUCT", ...(search.q ? { q: search.q } : {}) });
  const { grade: _grade, ...gradeFilters } = filters;
  const gradeCounts = useItemCounts(
    gameId,
    { group_by: "GRADE", product_id: product?.id ?? "", ...gradeFilters },
    product !== undefined && graded,
  );

  const set = (patch: Partial<ItemsSearch>, resetPage = true) =>
    void navigate({ search: (prev) => ({ ...prev, ...(resetPage ? { page: undefined } : {}), ...patch }) });
  const openId = search.open?.startsWith("item:") ? search.open.slice("item:".length) : undefined;
  const selection = useSelection<ItemRow>(`${product?.id}`, items.data?.items ?? [], (row) => row.id);
  const listed = product === undefined ? { attributes: [], defaults: [] } : listAttributes(product);
  const [shown, setShown, resetShown] = useShownColumns(`${gameId}:items:${product?.id ?? ""}`, listed.defaults);
  const drawer = useDrawerHistory(
    openId !== undefined,
    (next, options) =>
      void navigate({
        search: (prev) => ({ ...prev, open: next as ItemsSearch["open"] }),
        replace: options.replace,
        state: options.drawer === undefined ? {} : { drawer: options.drawer },
      }),
  );
  const listen = useListen();
  const cursor = useRowCursor({
    keys: items.data?.items.map((row) => row.id) ?? [],
    drawerOpen: search.open !== undefined,
    openKey: openId,
    onOpen: (id) => drawer.openFromList(`item:${id}`),
    onPlay: (id) => {
      const row = items.data?.items.find((r) => r.id === id);
      const audio = row === undefined ? undefined : audioCoverOf(gameId, row, product);
      if (audio === undefined) return false;
      listen.toggle(audio.src, { loop: audio.loop });
      return true;
    },
  });

  if (products.isPending) return <Skeleton active style={{ padding: 16 }} paragraph={{ rows: 8 }} />;
  if (products.isError)
    return <Alert type="error" showIcon title={errorTitle(products.error)} style={{ margin: 16 }} />;
  if (product === undefined)
    return (
      <Result
        status="404"
        title={search.product === undefined ? "这个游戏还没有产品" : `没有产品「${search.product}」`}
        extra={
          search.product === undefined ? null : (
            <Button type="primary" onClick={() => void navigate({ search: {} })}>
              回到素材库
            </Button>
          )
        }
      />
    );

  const fields = conditionFields(product, products.data.items);
  const counts = new Map(productCounts.data?.groups.map((g) => [g.key, g.count]));
  const now = Date.now();
  const sorted = (key: string) => ({ sorter: true, sortOrder: orderOf(search, key) });
  const columns: ListColumn<ItemRow>[] = [
    {
      key: "thumbnail",
      title: "图",
      render: (_, row) => (
        <ItemThumb
          gameId={gameId}
          thumbnail={row.thumbnail}
          product={product}
          alt={row.title}
          size={40}
          audio={audioCoverOf(gameId, row, product)}
        />
      ),
    },
    {
      key: "title",
      title: "名称",
      ...sorted("title"),
      render: (_, row) => (
        <Flex gap={4} align="center" wrap>
          <Typography.Text strong>{row.title}</Typography.Text>
          {row.recommended ? (
            <StatusTag tone={ITEM_MARKS.recommended.tone}>{ITEM_MARKS.recommended.title}</StatusTag>
          ) : null}
        </Flex>
      ),
    },
    ...(graded
      ? [
          {
            key: "grade",
            title: "档位",
            nowrap: true,
            ...sorted("grade"),
            render: (_: unknown, row: ItemRow) => <GradeTag grade={row.grade} ladder={ladder.data} />,
          },
        ]
      : []),
    ...listed.attributes
      .filter((attr) => shown.includes(attr.name))
      .map((attr) => ({
        ...attributeColumn<ItemRow>(attr),
        ...(attr.type === "LIST" ? {} : sorted(attributeColumnKey(attr.name))),
      })),
    {
      key: "created_at",
      title: "创建时间",
      nowrap: true,
      ...sorted("created_at"),
      // 默认排序就是「最新创建」：取消排序等于回到降序，所以这一列只在降序与升序间切换，不出现「未排序」
      // （antd 官方的不可取消写法）；其他列取消排序即回到它。
      sortDirections: ["descend", "ascend", "descend"],
      render: (_, row) => (
        <Tooltip title={formatAbsolute(row.created_at)}>
          <span>{formatRelative(row.created_at, now)}</span>
        </Tooltip>
      ),
    },
  ];
  const chips = filterChips(search, ladder.data, fields, (patch) => set(patch));
  const page = {
    current: search.page ?? 1,
    pageSize: PAGE_SIZE,
    onChange: (next: number) => set({ page: next }, false),
  };
  const view = search.view ?? "table";
  const rows = items.data?.items ?? [];
  const filtered = chips.length > 0;

  let body: ReactNode;
  if (items.isError) body = <Alert type="error" showIcon title={errorTitle(items.error)} />;
  else if (!items.isPending && items.data.total === 0)
    body = filtered ? (
      <Empty description="没有符合条件的件">
        <Button onClick={() => set({ q: undefined, grade: undefined, conditions: undefined })}>清除筛选</Button>
      </Empty>
    ) : (
      <Empty description={`还没有${product.title}：用「新建生产」产出后会出现在这里`} />
    );
  else if (view === "card")
    body = (
      <CardGrid<ItemRow>
        dataSource={rows}
        total={items.data?.total ?? 0}
        loading={items.isFetching}
        rowKey={(row) => row.id}
        cover={(row) => (
          <ItemThumb
            gameId={gameId}
            thumbnail={row.thumbnail}
            product={product}
            alt={row.title}
            size="cover"
            audio={audioCoverOf(gameId, row, product)}
          />
        )}
        title={(row) => row.title}
        meta={(row) => cardKeyAttributes(product, row.attributes).line}
        status={(row) => (
          <>
            {graded ? <GradeTag grade={row.grade} ladder={ladder.data} /> : null}
            {cardKeyAttributes(product, row.attributes).tags}
          </>
        )}
        action={(row) => <CardPlayButton gameId={gameId} row={row} />}
        onOpen={(row) => drawer.openFromList(`item:${row.id}`)}
        activeKey={cursor}
        page={page}
        selection={selection}
      />
    );
  else
    body = (
      <ListTable<ItemRow>
        dataSource={rows}
        total={items.data?.total ?? 0}
        loading={items.isFetching}
        columns={columns}
        rowKey={(row) => row.id}
        widthKey={`${gameId}:items:${product.id}`}
        onRowClick={(row) => drawer.openFromList(`item:${row.id}`)}
        activeRowKey={cursor}
        page={page}
        onSort={(key, order) => set(sortPatch(key, order))}
        selection={selection}
      />
    );

  return (
    <PageContainer
      title="素材库"
      tabs={active.map((p) => ({
        key: p.id,
        label: (
          <Flex gap={6} align="center">
            <ProductIcon product={p} />
            <span>
              {p.title} {counts.get(p.id) ?? (productCounts.data ? 0 : "")}
            </span>
          </Flex>
        ),
      }))}
      activeTab={product.id}
      extra={
        product.importable ? (
          <Button icon={<UploadOutlined />} onClick={() => setImporting(true)}>
            导入
          </Button>
        ) : null
      }
      onTabChange={(key) => void navigate({ search: { product: key, ...(search.view ? { view: search.view } : {}) } })}
    >
      <Flex vertical gap="small">
        <Toolbar
          search={{
            value: search.q ?? "",
            placeholder: "搜索名称或短码",
            onSearch: (q) => set({ q: q === "" ? undefined : q }),
          }}
          filters={
            <>
              {graded ? (
                <GradeFilter
                  ladder={ladder.data}
                  counts={gradeCounts.data ? new Map(gradeCounts.data.groups.map((g) => [g.key, g.count])) : undefined}
                  value={search.grade}
                  onChange={(grade) => set({ grade })}
                />
              ) : null}
              <ConditionToggle
                count={search.conditions?.length ?? 0}
                open={panelOpen}
                onToggle={() => setPanelOpen(!panelOpen)}
              />
            </>
          }
          sort={<SortSelect product={product} graded={graded} search={search} onChange={(patch) => set(patch)} />}
          view={{ value: view, onChange: (next) => set({ view: next === "table" ? undefined : next }, false) }}
          columns={
            <ColumnSetting
              columns={listed.attributes.map((attr) => ({ key: attr.name, title: attr.title }))}
              shown={shown}
              onChange={setShown}
              onReset={resetShown}
              disabled={view === "card"}
            />
          }
          views={
            <SavedViews
              gameId={gameId}
              page="items"
              schema={itemsViewSearch}
              current={itemsViewOf(search, product.id)}
              onApply={(saved) => void navigate({ search: saved })}
            />
          }
        />
        {panelOpen ? (
          <ConditionPanel
            key={`${product.id}:${JSON.stringify(search.conditions ?? [])}`}
            fields={fields}
            applied={search.conditions}
            onApply={(conditions) => set({ conditions })}
          />
        ) : null}
        <FilterChips chips={chips} onClearAll={() => set({ q: undefined, grade: undefined, conditions: undefined })} />
        {body}
      </Flex>
      <BatchBar count={selection.keys.length} onClear={selection.clear}>
        <ItemBatchActions gameId={gameId} selection={selection} product={product} ladder={ladder.data} />
      </BatchBar>
      <ObjectDrawer gameId={gameId} openRef={search.open} history={drawer} />
      {importing ? (
        <ImportDialog
          gameId={gameId}
          product={product}
          onClose={() => setImporting(false)}
          onImported={(id) => {
            setImporting(false);
            drawer.openFromList(`item:${id}`);
          }}
        />
      ) : null}
    </PageContainer>
  );
}
