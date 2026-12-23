// 试玩分享（ADR-0036 §2，列表页）：本游戏试玩分享的一页（P2），列出状态、用途、件、试玩器、创建时间与有效期；筛选状态、
// 用途（不筛时只列试玩，预览分享要主动筛出）、试玩器、创建时间（最近一段，P2 `created_at_from`）与件（完整 id，P2
// `item_id`）；可排序。分享只从件的「试玩」创建（ADR-0036），所以页面没有新建按钮；撤销（P3）按每行的 `actions.revoke`。
// 点行在抽屉打开它的件。
import { getRouteApi } from "@tanstack/react-router";
import { Alert, App, Button, Empty, Flex, Input, Popconfirm, Select, Skeleton, Tooltip, Typography } from "antd";
import { type ReactNode, useState } from "react";
import { errorTitle } from "../../api/client.ts";
import { useProducts } from "../../api/queries/games.ts";
import {
  type PlayShare,
  type PlayShareListQuery,
  usePlayers,
  usePlayShares,
  useRevokePlayShare,
} from "../../api/queries/play.ts";
import { ObjectDrawer, useDrawerHistory } from "../../components/detail-drawer.tsx";
import { ItemThumb } from "../../components/item/item-thumb.tsx";
import { type FilterChip, FilterChips } from "../../components/list/filter-chips.tsx";
import { Toolbar } from "../../components/list/toolbar.tsx";
import { type ListColumn, ListTable } from "../../components/list-table.tsx";
import { PageContainer } from "../../components/page-container.tsx";
import { DictTag } from "../../components/status-tag.tsx";
import { PLAY_SHARE_STATE, PLAYER_USE } from "../../dicts/index.ts";
import { formatAbsolute, shortCode } from "../../lib/format.ts";
import { PAGE_SIZE, type PlaySharesSearch, PURPOSES, SHARE_STATES, SORTS } from "./search.ts";

const route = getRouteApi("/games/$gameId/play-shares");

const SORT_TITLE: Readonly<Record<(typeof SORTS)[number], string>> = {
  "-created_at": "最近创建",
  created_at: "最早创建",
  "-expires_at": "最晚到期",
  expires_at: "最早到期",
};

const CLEARED: Partial<PlaySharesSearch> = {
  state: undefined,
  purpose: undefined,
  player: undefined,
  from: undefined,
  item: undefined,
};

const WINDOWS = [
  { key: "1h", label: "最近 1 小时", ms: 3_600_000 },
  { key: "24h", label: "最近 24 小时", ms: 86_400_000 },
  { key: "7d", label: "最近 7 天", ms: 7 * 86_400_000 },
  { key: "30d", label: "最近 30 天", ms: 30 * 86_400_000 },
] as const;

const UUID = /^[0-9a-f-]{36}$/;

/** The list query of the URL state. */
export const listQuery = (search: PlaySharesSearch): PlayShareListQuery => ({
  ...(search.state ? { state: search.state } : {}),
  ...(search.purpose ? { purpose: search.purpose } : {}),
  ...(search.player ? { player_id: search.player } : {}),
  ...(search.from ? { created_at_from: search.from } : {}),
  ...(search.item ? { item_id: search.item } : {}),
  sort: [search.sort ?? "-created_at"],
  page: search.page ?? 1,
  page_size: PAGE_SIZE,
});

/** 撤销, enabled by the row's `actions.revoke`; clicks stay out of the row (which opens the item). */
function Revoke({ gameId, row }: { readonly gameId: string; readonly row: PlayShare }) {
  const { message } = App.useApp();
  const revoke = useRevokePlayShare(gameId);
  const state = row.actions.revoke;
  const button = (
    <Button size="small" type="link" danger disabled={!state.allowed} loading={revoke.isPending}>
      撤销
    </Button>
  );
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the button inside is the control
    // biome-ignore lint/a11y/useKeyWithClickEvents: as above
    <span onClick={(event) => event.stopPropagation()}>
      {state.allowed ? (
        <Popconfirm
          title={row.item.purged ? "撤销这次分享？" : `撤销「${row.item.title}」的这次分享？`}
          description="已打开的试玩页随即失效。"
          okText="撤销"
          okButtonProps={{ danger: true }}
          cancelText="不撤销"
          onConfirm={() =>
            revoke.mutate(row.id, {
              onSuccess: () => void message.success("已撤销"),
              onError: (error) => void message.error(errorTitle(error)),
            })
          }
        >
          {button}
        </Popconfirm>
      ) : (
        <Tooltip title={state.reason ?? "当前不能撤销"}>
          <span>{button}</span>
        </Tooltip>
      )}
    </span>
  );
}

export function PlaySharesPage() {
  const { gameId } = route.useParams();
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const products = useProducts(gameId);
  const players = usePlayers(gameId);
  const shares = usePlayShares(gameId, listQuery(search));
  const [itemDraft, setItemDraft] = useState(search.item ?? "");
  const set = (patch: Partial<PlaySharesSearch>, resetPage = true) =>
    void navigate({ search: (prev) => ({ ...prev, ...(resetPage ? { page: undefined } : {}), ...patch }) });
  const drawer = useDrawerHistory(
    search.open !== undefined,
    (next, options) =>
      void navigate({
        search: (prev) => ({ ...prev, open: next as PlaySharesSearch["open"] }),
        replace: options.replace,
        state: options.drawer === undefined ? {} : { drawer: options.drawer },
      }),
  );
  if (products.isPending || players.isPending)
    return <Skeleton active style={{ padding: 16 }} paragraph={{ rows: 8 }} />;
  if (products.isError || players.isError)
    return <Alert type="error" showIcon title={errorTitle(products.error ?? players.error)} style={{ margin: 16 }} />;
  const productList = products.data.items;
  const playerList = players.data.items;

  const playerTitle = (id: string) => playerList.find((p) => p.id === id)?.title ?? id;
  /** 被筛的件的标题取自返回的行，取不到时显示短码。 */
  const itemName = (id: string) => {
    const item = shares.data?.items.find((row) => row.item.id === id)?.item;
    return item && !item.purged ? item.title : shortCode(id);
  };
  const columns: ListColumn<PlayShare>[] = [
    {
      key: "state",
      title: "状态",
      nowrap: true,
      render: (_, row) => <DictTag dict={PLAY_SHARE_STATE} value={row.state} />,
    },
    {
      key: "purpose",
      title: "用途",
      nowrap: true,
      render: (_, row) => <DictTag dict={PLAYER_USE} value={row.purpose} />,
    },
    {
      key: "item",
      title: "件",
      render: (_, { item }) => {
        if (item.purged) return <Typography.Text type="secondary">件已清除</Typography.Text>;
        const product = productList.find((p) => p.id === item.product_id);
        return (
          <Flex gap="small" align="center">
            <ItemThumb gameId={gameId} thumbnail={item.thumbnail} product={product} alt={item.title} size={32} />
            <Typography.Text strong>{item.title}</Typography.Text>
          </Flex>
        );
      },
    },
    { key: "player", title: "试玩器", nowrap: true, render: (_, row) => playerTitle(row.player_id) },
    { key: "created_at", title: "创建时间", nowrap: true, render: (_, row) => formatAbsolute(row.created_at) },
    {
      key: "expires_at",
      title: "有效期至",
      nowrap: true,
      render: (_, row) =>
        row.revoked_at === null ? (
          formatAbsolute(row.expires_at)
        ) : (
          <Typography.Text type="secondary">已于 {formatAbsolute(row.revoked_at)} 撤销</Typography.Text>
        ),
    },
    { key: "actions", title: "操作", nowrap: true, render: (_, row) => <Revoke gameId={gameId} row={row} /> },
  ];
  const chips: FilterChip[] = [
    ...(search.state
      ? [
          {
            key: "state",
            label: `状态：${search.state.map((s) => PLAY_SHARE_STATE[s].title).join("、")}`,
            onClose: () => set({ state: undefined }),
          },
        ]
      : []),
    ...(search.purpose
      ? [
          {
            key: "purpose",
            label: `用途：${search.purpose.map((p) => PLAYER_USE[p].title).join("、")}`,
            onClose: () => set({ purpose: undefined }),
          },
        ]
      : []),
    ...(search.player
      ? [{ key: "player", label: `试玩器：${playerTitle(search.player)}`, onClose: () => set({ player: undefined }) }]
      : []),
    ...(search.from
      ? [{ key: "from", label: `创建于 ${formatAbsolute(search.from)} 之后`, onClose: () => set({ from: undefined }) }]
      : []),
    ...(search.item
      ? [
          {
            key: "item",
            label: `件：${itemName(search.item)}`,
            onClose: () => {
              setItemDraft("");
              set({ item: undefined });
            },
          },
        ]
      : []),
  ];

  let body: ReactNode;
  if (shares.isError) body = <Alert type="error" showIcon title={errorTitle(shares.error)} />;
  else if (!shares.isPending && shares.data.total === 0)
    body =
      chips.length > 0 ? (
        <Empty description="没有符合条件的分享">
          <Button onClick={() => set(CLEARED)}>清除筛选</Button>
        </Empty>
      ) : (
        <Empty description="还没有试玩分享：在件详情点「试玩」即创建一次分享" />
      );
  else
    body = (
      <ListTable<PlayShare>
        dataSource={shares.data?.items ?? []}
        total={shares.data?.total ?? 0}
        loading={shares.isPending}
        columns={columns}
        rowKey={(row) => row.id}
        widthKey={`${gameId}:play-shares`}
        onRowClick={(row) => drawer.openFromList(`item:${row.item.id}`)}
        page={{ current: search.page ?? 1, pageSize: PAGE_SIZE, onChange: (next) => set({ page: next }, false) }}
      />
    );

  return (
    <PageContainer surface title="试玩分享">
      <Flex vertical gap="small">
        <Toolbar
          filters={
            <>
              <Select<string[]>
                aria-label="状态"
                mode="multiple"
                allowClear
                placeholder="状态"
                style={{ minWidth: 140 }}
                value={search.state ? [...search.state] : []}
                options={SHARE_STATES.map((s) => ({ value: s, label: PLAY_SHARE_STATE[s].title }))}
                onChange={(next) => set({ state: next.length === 0 ? undefined : (next as PlaySharesSearch["state"]) })}
              />
              <Select<string[]>
                aria-label="用途"
                mode="multiple"
                style={{ minWidth: 140 }}
                // Without a purpose filter the server lists PLAY shares only: shown as such.
                value={search.purpose ? [...search.purpose] : ["PLAY"]}
                options={PURPOSES.map((p) => ({ value: p, label: PLAYER_USE[p].title }))}
                onChange={(next) =>
                  set({
                    purpose:
                      next.length === 0 || (next.length === 1 && next[0] === "PLAY")
                        ? undefined
                        : (next as PlaySharesSearch["purpose"]),
                  })
                }
              />
              <Select<string>
                aria-label="试玩器"
                allowClear
                placeholder="试玩器"
                style={{ minWidth: 140 }}
                value={search.player ?? null}
                options={playerList.map((p) => ({ value: p.id, label: p.title }))}
                onChange={(next) => set({ player: next ?? undefined })}
              />
              <Select<string>
                aria-label="创建时间"
                allowClear
                placeholder="创建时间"
                style={{ minWidth: 130 }}
                value={null}
                options={WINDOWS.map((w) => ({ value: w.key, label: w.label }))}
                onChange={(key) => {
                  const window = WINDOWS.find((w) => w.key === key);
                  set({ from: window ? new Date(Date.now() - window.ms).toISOString() : undefined });
                }}
              />
              <Input.Search
                aria-label="件 id"
                allowClear
                placeholder="件 id（完整）"
                style={{ width: 220 }}
                value={itemDraft}
                status={itemDraft === "" || UUID.test(itemDraft) ? "" : "error"}
                onChange={(event) => setItemDraft(event.target.value.trim())}
                onSearch={(value) =>
                  value === "" ? set({ item: undefined }) : UUID.test(value) && set({ item: value })
                }
              />
            </>
          }
          sort={
            <Select
              aria-label="排序"
              style={{ width: 120 }}
              value={search.sort ?? "-created_at"}
              options={SORTS.map((sort) => ({ value: sort, label: SORT_TITLE[sort] }))}
              onChange={(next) => set({ sort: next === "-created_at" ? undefined : next })}
            />
          }
        />
        <FilterChips chips={chips} onClearAll={() => set(CLEARED)} />
        {body}
      </Flex>
      <ObjectDrawer gameId={gameId} openRef={search.open} history={drawer} />
    </PageContainer>
  );
}
