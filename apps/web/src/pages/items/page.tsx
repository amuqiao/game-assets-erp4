// 素材库用产品目录组织全部原件。需审核的产品默认看图选片，可按人工决定筛选。
// 审核后才可作为正式原料，详情保留原图缩放、机器读数、报告和生产来源。
import { UploadOutlined } from "@ant-design/icons";
import { getRouteApi } from "@tanstack/react-router";
import { Alert, Button, Empty, Flex, Result, Skeleton, Tooltip, Typography } from "antd";
import { type ReactNode, useState } from "react";
import { errorTitle } from "../../api/client.ts";
import { useJobTypes, useProducts } from "../../api/queries/games.ts";
import {
  type ItemQuery,
  type ItemRow,
  useGradeLadder,
  useImportItem,
  useItemCounts,
  useItemSearch,
} from "../../api/queries/items.ts";
import { useListen } from "../../components/content/audio-listen.tsx";
import { ObjectDrawer, useDrawerHistory } from "../../components/detail-drawer.tsx";
import {
  attributeColumn,
  attributeColumnKey,
  cardKeyAttributes,
  listAttributes,
} from "../../components/item/attribute-column.tsx";
import { ImportDialog } from "../../components/item/import-dialog.tsx";
import { GradeTag, hasGradeLadder, ItemThumb } from "../../components/item/item-thumb.tsx";
import { ProductDirectory } from "../../components/item/product-directory.tsx";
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
import { JobTypeKey } from "../../components/production/job-reference.tsx";
import { StatusTag } from "../../components/status-tag.tsx";
import { ITEM_MARKS } from "../../dicts/index.ts";
import { audioCoverOf } from "../../lib/audio.ts";
import { conditionFields } from "../../lib/conditions.ts";
import { formatAbsolute, formatRelative, shortCode } from "../../lib/format.ts";
import { ItemBatchActions } from "./batch.tsx";
import { ConditionPanel, ConditionToggle, filterChips, GradeFilter, gradeChoices, SortSelect } from "./filters.tsx";
import { CardPlayButton } from "./play.tsx";
import { CardReview, ReviewActions, ReviewTag } from "./review-actions.tsx";
import { ReviewFilter } from "./review-controls.tsx";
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
  const importItem = useImportItem(gameId);
  const [importing, setImporting] = useState(false);
  const products = useProducts(gameId);
  const active = products.data?.items.filter((p) => p.pending === null) ?? [];
  const product = search.product === undefined ? active[0] : products.data?.items.find((p) => p.id === search.product);
  const reviewing = product?.review_required === true;
  const view = search.view ?? (reviewing ? "card" : "table");
  const jobTypes = useJobTypes(gameId, view === "card");
  const invalidReview = search.review !== undefined && !reviewing;
  const ladder = useGradeLadder(gameId, product?.id);
  const graded = hasGradeLadder(ladder.data);
  const gradeRequested = search.grade !== undefined || search.sort?.endsWith("grade") === true;
  const invalidGrade =
    gradeRequested &&
    (!graded || search.grade?.some((id) => !gradeChoices(ladder.data).some((choice) => choice.id === id)));
  const filters = {
    ...(reviewing ? { review_status: search.review ?? "ALL" } : {}),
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
  const items = useItemSearch(gameId, query, product !== undefined && !invalidGrade && !invalidReview);
  const visibleItems = invalidGrade || items.isPlaceholderData ? undefined : items.data;
  const productCounts = useItemCounts(gameId, {
    group_by: "PRODUCT",
    ...(search.q ? { q: search.q } : {}),
    // 产品目录始终显示全部件数，当前产品的状态过滤不能把其他产品归零。
    ...(products.data?.items.some((p) => p.review_required) ? { review_status: "ALL" } : {}),
  });
  const { grade: _grade, ...gradeFilters } = filters;
  const gradeCounts = useItemCounts(
    gameId,
    { group_by: "GRADE", product_id: product?.id ?? "", ...gradeFilters },
    product !== undefined && graded,
  );

  const set = (patch: Partial<ItemsSearch>, resetPage = true) =>
    void navigate({ search: (prev) => ({ ...prev, ...(resetPage ? { page: undefined } : {}), ...patch }) });
  const openId = search.open?.startsWith("item:") ? search.open.slice("item:".length) : undefined;
  const selection = useSelection<ItemRow>(
    `${gameId}:${product?.id}:${search.review ?? "ALL"}`,
    visibleItems?.items ?? [],
    (row) => row.id,
  );
  const listed = product === undefined ? { attributes: [], defaults: [] } : listAttributes(product);
  const [shown, setShown, resetShown, removedColumns] = useShownColumns(
    `${gameId}:items:${product?.id ?? ""}`,
    listed.defaults,
    listed.attributes.map((attribute) => attribute.name),
  );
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
    keys: visibleItems?.items.map((row) => row.id) ?? [],
    drawerOpen: search.open !== undefined,
    openKey: openId,
    onOpen: (id) => drawer.openFromList(`item:${id}`),
    onPlay: (id) => {
      const row = visibleItems?.items.find((r) => r.id === id);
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
    ...(product.review_required
      ? [{ key: "review", title: "人工审核", render: (_: unknown, row: ItemRow) => <ReviewTag review={row.review} /> }]
      : []),
    {
      key: "title",
      title: "预览与名称",
      ...sorted("title"),
      onCell: () => ({ style: { minWidth: 210, maxWidth: 320 } }),
      render: (_, row) => (
        <Flex gap={12} align="center">
          <ItemThumb
            gameId={gameId}
            thumbnail={row.thumbnail}
            product={product}
            alt={row.title}
            size={42}
            audio={audioCoverOf(gameId, row, product)}
          />
          <Flex vertical gap={2} style={{ minWidth: 0 }}>
            <Typography.Link
              href="#"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                drawer.openFromList(`item:${row.id}`);
              }}
              style={{ fontWeight: 600, overflowWrap: "anywhere" }}
            >
              {row.title}
            </Typography.Link>
            {row.recommended ? (
              <StatusTag tone={ITEM_MARKS.recommended.tone}>{ITEM_MARKS.recommended.title}</StatusTag>
            ) : null}
          </Flex>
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
      className: "item-created-at",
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
  // 只读一次生产目录，用落件枚举匹配入口。批量别名与编排父任务不替代直接工艺。
  const routes = (jobTypes.data?.items ?? []).flatMap((job) => {
    const method = job.production_method;
    const marker = method?.route?.output;
    if (!marker || !method?.route || method.primary_product_id !== product.id || method.entry_type !== job.type)
      return [];
    return [{ ...marker, type: job.type, label: `${method.route.code} · ${method.route.family}` }];
  });
  const sourceOf = (row: ItemRow) =>
    row.producer_job_id ? routes.find((r) => row.attributes[r.attribute] === r.value) : undefined;
  const rows = visibleItems?.items ?? [];
  const filtered = chips.length > 0;

  let body: ReactNode;
  if (invalidReview)
    body = (
      <Result
        status="warning"
        title="这个产品不需要人工审核"
        extra={<Button onClick={() => set({ review: undefined })}>清除审核条件</Button>}
      />
    );
  else if (gradeRequested && ladder.isPending) body = <Skeleton active />;
  else if (gradeRequested && ladder.isError) body = <Alert type="error" showIcon title={errorTitle(ladder.error)} />;
  else if (invalidGrade)
    body = (
      <Result
        status="warning"
        title="当前产品不支持所选档位或排序"
        extra={
          <Button
            onClick={() => set({ grade: undefined, sort: search.sort?.endsWith("grade") ? undefined : search.sort })}
          >
            清除失效档位条件
          </Button>
        }
      />
    );
  else if (items.isError) body = <Alert type="error" showIcon title={errorTitle(items.error)} />;
  else if (visibleItems?.total === 0)
    body = filtered ? (
      <Empty description="没有符合条件的件">
        <Button onClick={() => set({ q: undefined, grade: undefined, conditions: undefined })}>清除筛选</Button>
      </Empty>
    ) : (
      <Empty
        description={reviewing ? "这个审核状态下没有素材" : `还没有${product.title}：用「新建生产」产出后会出现在这里`}
      />
    );
  else if (view === "card")
    body = (
      <CardGrid<ItemRow>
        minCardWidth={reviewing ? 230 : undefined}
        dataSource={rows}
        total={visibleItems?.total ?? 0}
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
        meta={(row) =>
          [
            cardKeyAttributes(product, row.attributes).line,
            !sourceOf(row) && reviewing
              ? row.producer_job_id
                ? `生产 Job ${shortCode(row.producer_job_id)}`
                : "外部导入"
              : "",
          ]
            .filter(Boolean)
            .join(" · ")
        }
        status={(row) => {
          const source = sourceOf(row);
          return (
            <>
              {source ? (
                <Flex vertical style={{ width: "100%", minWidth: 0 }}>
                  <Typography.Text strong style={{ fontSize: 12 }}>
                    {source.label}
                  </Typography.Text>
                  <JobTypeKey type={source.type} />
                </Flex>
              ) : null}
              {graded ? <GradeTag grade={row.grade} ladder={ladder.data} /> : null}
              {cardKeyAttributes(product, row.attributes).tags}
            </>
          );
        }}
        action={(row) =>
          reviewing ? (
            <CardReview
              gameId={gameId}
              item={row}
              reviewTags={product.review_tags}
              onOpen={() => drawer.openFromList(`item:${row.id}`)}
            />
          ) : (
            <CardPlayButton gameId={gameId} row={row} />
          )
        }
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
        total={visibleItems?.total ?? 0}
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

  const switchProduct = (key: string) => {
    if (key !== product.id) void navigate({ search: { product: key, ...(search.view ? { view: search.view } : {}) } });
  };
  return (
    <PageContainer
      title="素材库"
      context={`${product.title} · ${visibleItems?.total ?? "—"} 件`}
      directory={
        <ProductDirectory
          products={active}
          selected={product.id}
          counts={Object.fromEntries(counts)}
          onSelect={switchProduct}
        />
      }
      extra={
        <Flex align="center" gap="small">
          {product.importable ? (
            <Button
              icon={<UploadOutlined />}
              onClick={() => {
                importItem.reset();
                setImporting(true);
              }}
            >
              导入
            </Button>
          ) : null}
          <Button
            type="primary"
            onClick={() =>
              void navigate({
                to: "/games/$gameId/production/new",
                params: { gameId },
                search: { product: product.id },
              })
            }
          >
            新建生产
          </Button>
        </Flex>
      }
    >
      <Flex vertical gap="small">
        {reviewing ? (
          <Alert
            type="info"
            showIcon
            title="历史原件与新候选统一展示。人工采用后才能作为正式原料，机器评分用于辅助比较。"
          />
        ) : null}
        {productCounts.isError && <Alert type="error" showIcon title={errorTitle(productCounts.error)} />}
        {ladder.isError && !gradeRequested && <Alert type="error" showIcon title={errorTitle(ladder.error)} />}
        <Toolbar
          search={{
            value: search.q ?? "",
            placeholder: "搜索名称或短码",
            onSearch: (q) => set({ q: q === "" ? undefined : q }),
          }}
          filters={
            <>
              {reviewing && !invalidReview ? (
                <ReviewFilter
                  value={search.review ?? "ALL"}
                  onChange={(review) => set({ review: review === "ALL" ? undefined : review })}
                />
              ) : null}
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
          view={{
            value: view,
            onChange: (next) => set({ view: next === (reviewing ? "card" : "table") ? undefined : next }, false),
          }}
          columns={
            <ColumnSetting
              columns={listed.attributes.map((attr) => ({ key: attr.name, title: attr.title }))}
              shown={shown}
              onChange={setShown}
              onReset={resetShown}
              disabled={view === "card"}
              removed={removedColumns}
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
        {removedColumns.length > 0 && (
          <Alert
            type="info"
            title={`${removedColumns.length} 个已移除字段不再显示`}
            action={
              <Button size="small" onClick={resetShown}>
                恢复产品默认
              </Button>
            }
          />
        )}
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
        {reviewing ? (
          <ReviewActions
            key={`${gameId}:${product.id}:${search.review}`}
            gameId={gameId}
            reviewTags={product.review_tags}
            items={selection.rows}
            onComplete={selection.onChange}
          />
        ) : null}
        <ItemBatchActions gameId={gameId} selection={selection} product={product} ladder={ladder.data} />
      </BatchBar>
      <ObjectDrawer gameId={gameId} openRef={search.open} history={drawer} />
      {importing ? (
        <ImportDialog
          importItem={importItem}
          errorTitle={errorTitle}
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
