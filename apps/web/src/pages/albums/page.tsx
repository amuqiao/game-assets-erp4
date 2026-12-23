// 册 (ADR-0036 §2, list template, can show cards): one page of albums (A1) with their state, fill progress, slot count
// and update time; filters for the name, the state and the fill; a sort; table or cards. Clicking a row (or a card, or
// Enter on the highlighted one) opens the album in the editor — ADR-0034's exception: no drawer. j / k and ↑ / ↓
// move through the rows; 「常用视图」 keeps named filter / view combinations. 新建 takes a name and a slot template; 复制
// and 删除 follow each row's `actions`.
import { getRouteApi, Link } from "@tanstack/react-router";
import { Alert, App, Button, Empty, Flex, Popconfirm, Progress, Select, Skeleton, Tooltip, Typography } from "antd";
import { type ReactNode, useState } from "react";
import { errorTitle } from "../../api/client.ts";
import {
  type AlbumListQuery,
  type AlbumRow,
  useAlbums,
  useCopyAlbum,
  useDeleteAlbumRow,
} from "../../api/queries/albums.ts";
import { useProducts } from "../../api/queries/games.ts";
import { ItemThumb } from "../../components/item/item-thumb.tsx";
import { CardGrid } from "../../components/list/card-grid.tsx";
import { type FilterChip, FilterChips } from "../../components/list/filter-chips.tsx";
import { SavedViews } from "../../components/list/saved-views.tsx";
import { Toolbar } from "../../components/list/toolbar.tsx";
import { useRowCursor } from "../../components/list/use-row-cursor.ts";
import { type ListColumn, ListTable } from "../../components/list-table.tsx";
import { PageContainer } from "../../components/page-container.tsx";
import { DictTag } from "../../components/status-tag.tsx";
import { ALBUM_STATE } from "../../dicts/index.ts";
import { formatAbsolute, formatNumber, formatRelative } from "../../lib/format.ts";
import { CreateAlbumDialog } from "./create-dialog.tsx";
import { ALBUM_STATES, type AlbumsSearch, albumsViewOf, albumsViewSearch, PAGE_SIZE, SORTS } from "./search.ts";

const route = getRouteApi("/games/$gameId/albums");

const SORT_TITLE: Readonly<Record<(typeof SORTS)[number], string>> = {
  "-updated_at": "最近更新",
  "-created_at": "最近新建",
  name: "名称",
};

const CLEARED: Partial<AlbumsSearch> = { q: undefined, state: undefined, filled: undefined };

/** The list query of the URL state. */
export const listQuery = (search: AlbumsSearch): AlbumListQuery => ({
  ...(search.q ? { q: search.q } : {}),
  ...(search.state ? { state: search.state } : {}),
  ...(search.filled === undefined ? {} : { filled: search.filled }),
  sort: [search.sort ?? "-updated_at"],
  page: search.page ?? 1,
  page_size: PAGE_SIZE,
});

const fillText = (row: AlbumRow) => `${formatNumber(row.fill.filled_count)} / ${formatNumber(row.fill.cell_count)}`;

function Fill({ row }: { readonly row: AlbumRow }) {
  const { cell_count: total, filled_count: filled } = row.fill;
  if (total === filled)
    return (
      <Typography.Text type="secondary" aria-label={`填充 ${fillText(row)}`}>
        {fillText(row)}
      </Typography.Text>
    );
  return (
    <Progress
      size="small"
      style={{ width: 160, margin: 0 }}
      percent={total === 0 ? 0 : Math.floor((filled / total) * 100)}
      format={() => fillText(row)}
      aria-label={`填充 ${fillText(row)}`}
    />
  );
}

type ActionState = AlbumRow["actions"]["copy"];

/** A button `actions` enables or disables; disabled, it shows the API's reason on hover. */
const gated = (state: ActionState, button: ReactNode) =>
  state.allowed ? (
    button
  ) : (
    <Tooltip title={state.reason ?? "当前不能执行"}>
      <span>{button}</span>
    </Tooltip>
  );

/** 复制 and 删除 of one row, each enabled by the row's `actions`; clicks stay out of the row (which opens it). */
function RowActions({ gameId, row }: { readonly gameId: string; readonly row: AlbumRow }) {
  const { message } = App.useApp();
  const copy = useCopyAlbum(gameId);
  const remove = useDeleteAlbumRow(gameId);
  const fail = (error: unknown) => void message.error(errorTitle(error));
  return (
    // A container that only keeps clicks (also those of the confirm popup, which React bubbles here) from the row.
    // biome-ignore lint/a11y/noStaticElementInteractions: the buttons inside are the controls
    // biome-ignore lint/a11y/useKeyWithClickEvents: as above
    <span onClick={(event) => event.stopPropagation()}>
      <Flex gap={4} align="center">
        <Link to="/games/$gameId/albums/$albumId" params={{ gameId, albumId: row.id }}>
          {row.state === "DRAFT" ? "继续编排" : "查看详情"}
        </Link>
        {gated(
          row.actions.copy,
          <Button
            size="small"
            type="link"
            disabled={!row.actions.copy.allowed}
            loading={copy.isPending}
            onClick={() =>
              copy.mutate(
                { albumId: row.id },
                { onSuccess: (album) => void message.success(`已复制为「${album.name}」`), onError: fail },
              )
            }
          >
            复制
          </Button>,
        )}
        {gated(
          row.actions.delete,
          <Popconfirm
            title={`删除「${row.name}」？`}
            okText="删除"
            okButtonProps={{ danger: true }}
            cancelText="不删除"
            disabled={!row.actions.delete.allowed}
            onConfirm={() => remove.mutate(row.id, { onSuccess: () => void message.success("已删除"), onError: fail })}
          >
            <Button size="small" type="text" disabled={!row.actions.delete.allowed} loading={remove.isPending}>
              删除
            </Button>
          </Popconfirm>,
        )}
      </Flex>
    </span>
  );
}

export function AlbumsPage() {
  const { gameId } = route.useParams();
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const products = useProducts(gameId);
  const albums = useAlbums(gameId, listQuery(search));
  const [creating, setCreating] = useState(false);
  const rows = albums.data?.items ?? [];
  const set = (patch: Partial<AlbumsSearch>, resetPage = true) =>
    void navigate({ search: (prev) => ({ ...prev, ...(resetPage ? { page: undefined } : {}), ...patch }) });
  const openAlbum = (albumId: string) =>
    void navigate({ to: "/games/$gameId/albums/$albumId", params: { gameId, albumId }, search: {} });
  const cursor = useRowCursor({
    keys: rows.map((row) => row.id),
    drawerOpen: false,
    openKey: undefined,
    onOpen: openAlbum,
  });
  if (products.isPending) return <Skeleton active style={{ padding: 16 }} paragraph={{ rows: 8 }} />;
  if (products.isError)
    return <Alert type="error" showIcon title={errorTitle(products.error)} style={{ margin: 16 }} />;

  const now = Date.now();
  const columns: ListColumn<AlbumRow>[] = [
    { key: "name", title: "名称", render: (_, row) => <Typography.Text strong>{row.name}</Typography.Text> },
    { key: "state", title: "状态", nowrap: true, render: (_, row) => <DictTag dict={ALBUM_STATE} value={row.state} /> },
    { key: "fill", title: "填充", nowrap: true, render: (_, row) => <Fill row={row} /> },
    { key: "slots", title: "册位数", nowrap: true, align: "right", render: (_, row) => formatNumber(row.slot_count) },
    {
      key: "updated_at",
      title: "更新时间",
      nowrap: true,
      render: (_, row) => <span title={formatAbsolute(row.updated_at)}>{formatRelative(row.updated_at, now)}</span>,
    },
    { key: "actions", title: "操作", nowrap: true, render: (_, row) => <RowActions gameId={gameId} row={row} /> },
  ];
  const chips: FilterChip[] = [
    ...(search.q ? [{ key: "q", label: `名称：${search.q}`, onClose: () => set({ q: undefined }) }] : []),
    ...(search.state
      ? [
          {
            key: "state",
            label: `状态：${search.state.map((state) => ALBUM_STATE[state].title).join("、")}`,
            onClose: () => set({ state: undefined }),
          },
        ]
      : []),
    ...(search.filled === undefined
      ? []
      : [{ key: "filled", label: search.filled ? "已填满" : "未填满", onClose: () => set({ filled: undefined }) }]),
  ];
  const page = {
    current: search.page ?? 1,
    pageSize: PAGE_SIZE,
    onChange: (next: number) => set({ page: next }, false),
  };
  const view = search.view ?? "table";

  let body: ReactNode;
  if (albums.isError) body = <Alert type="error" showIcon title={errorTitle(albums.error)} />;
  else if (!albums.isPending && albums.data.total === 0)
    body =
      chips.length > 0 ? (
        <Empty description="没有符合条件的册">
          <Button onClick={() => set(CLEARED)}>清除筛选</Button>
        </Empty>
      ) : (
        <Empty description="还没有册">
          <Button type="primary" onClick={() => setCreating(true)}>
            新建册
          </Button>
        </Empty>
      );
  else if (view === "card")
    body = (
      <CardGrid<AlbumRow>
        dataSource={rows}
        total={albums.data?.total ?? 0}
        loading={albums.isPending}
        rowKey={(row) => row.id}
        cover={(row) => (
          <ItemThumb gameId={gameId} thumbnail={row.cover} product={undefined} alt={row.name} size="cover" />
        )}
        title={(row) => row.name}
        status={(row) => (
          <Flex gap="small" align="center">
            <DictTag dict={ALBUM_STATE} value={row.state} />
            <Typography.Text type="secondary">{fillText(row)}</Typography.Text>
          </Flex>
        )}
        onOpen={(row) => openAlbum(row.id)}
        activeKey={cursor}
        page={page}
      />
    );
  else
    body = (
      <ListTable<AlbumRow>
        dataSource={rows}
        total={albums.data?.total ?? 0}
        loading={albums.isPending}
        columns={columns}
        rowKey={(row) => row.id}
        widthKey={`${gameId}:albums`}
        onRowClick={(row) => openAlbum(row.id)}
        activeRowKey={cursor}
        page={page}
      />
    );

  return (
    <PageContainer
      surface
      title="册"
      extra={
        <Button type="primary" onClick={() => setCreating(true)}>
          新建册
        </Button>
      }
    >
      <Flex vertical gap="small">
        <Toolbar
          search={{
            value: search.q ?? "",
            placeholder: "搜索名称",
            onSearch: (q) => set({ q: q === "" ? undefined : q }),
          }}
          filters={
            <>
              <Select<string[]>
                aria-label="状态"
                mode="multiple"
                allowClear
                placeholder="状态"
                style={{ minWidth: 140 }}
                value={search.state ? [...search.state] : []}
                options={ALBUM_STATES.map((state) => ({ value: state, label: ALBUM_STATE[state].title }))}
                onChange={(next) => set({ state: next.length === 0 ? undefined : (next as AlbumsSearch["state"]) })}
              />
              <Select<"all" | "filled" | "unfilled">
                aria-label="填充"
                style={{ width: 120 }}
                value={search.filled === undefined ? "all" : search.filled ? "filled" : "unfilled"}
                options={[
                  { value: "all", label: "全部填充" },
                  { value: "filled", label: "已填满" },
                  { value: "unfilled", label: "未填满" },
                ]}
                onChange={(next) => set({ filled: next === "all" ? undefined : next === "filled" })}
              />
            </>
          }
          sort={
            <Select
              aria-label="排序"
              style={{ width: 120 }}
              value={search.sort ?? "-updated_at"}
              options={SORTS.map((sort) => ({ value: sort, label: SORT_TITLE[sort] }))}
              onChange={(next) => set({ sort: next === "-updated_at" ? undefined : next })}
            />
          }
          view={{ value: view, onChange: (next) => set({ view: next === "table" ? undefined : next }, false) }}
          views={
            <SavedViews
              gameId={gameId}
              page="albums"
              schema={albumsViewSearch}
              current={albumsViewOf(search)}
              onApply={(saved) => void navigate({ search: saved })}
            />
          }
        />
        <FilterChips chips={chips} onClearAll={() => set(CLEARED)} />
        {body}
      </Flex>
      {creating ? (
        <CreateAlbumDialog
          gameId={gameId}
          products={products.data.items}
          onCreated={(album) => openAlbum(album.id)}
          onClose={() => setCreating(false)}
        />
      ) : null}
    </PageContainer>
  );
}
