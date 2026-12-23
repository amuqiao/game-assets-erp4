// 回收站 (ADR-0036 §2, list template, table only; 设置 group per ADR-0036 §1): deleted items and albums merged by deletion
// time (T1), filtered by kind, title and deletion time on the server. Rows are selected across pages for the two batch
// actions (ADR-0020 §3): 恢复 (T2) and 永久清除 (T3, after typing the confirmation word), each enabled while a
// selected entry's `actions` allows it and capped at 100 entries. Both end with the per-entry results — a restored
// album lists the cells it emptied — and only the failed entries stay selected. A deleted item opens in the drawer.
import { DeleteOutlined, UndoOutlined } from "@ant-design/icons";
import { getRouteApi } from "@tanstack/react-router";
import { Alert, App, Button, Empty, Flex, Select, Tooltip, Typography } from "antd";
import { type ReactNode, useState } from "react";
import { errorTitle } from "../../api/client.ts";
import {
  MAX_TRASH_BATCH,
  type PurgeResult,
  type RestoreResult,
  type TrashEntry,
  type TrashListQuery,
  usePurgeTrash,
  useRestoreTrash,
  useTrashEntries,
} from "../../api/queries/trash.ts";
import { ObjectDrawer, useDrawerHistory } from "../../components/detail-drawer.tsx";
import { ItemThumb } from "../../components/item/item-thumb.tsx";
import { BatchBar, BatchOutcome, batchBlocked, isFailure } from "../../components/list/batch-bar.tsx";
import { type FilterChip, FilterChips } from "../../components/list/filter-chips.tsx";
import { Toolbar } from "../../components/list/toolbar.tsx";
import { useSelection } from "../../components/list/use-selection.ts";
import { type ListColumn, ListTable } from "../../components/list-table.tsx";
import { PageContainer } from "../../components/page-container.tsx";
import { DictTag } from "../../components/status-tag.tsx";
import { TRASH_KIND } from "../../dicts/index.ts";
import { formatAbsolute, formatRelative } from "../../lib/format.ts";
import { ClearedCells } from "./cleared-cells.tsx";
import { PurgeDialog } from "./purge-dialog.tsx";
import { PAGE_SIZE, SORTS, TRASH_KINDS, type TrashSearch } from "./search.ts";

const route = getRouteApi("/games/$gameId/trash");

const SORT_TITLE: Readonly<Record<(typeof SORTS)[number], string>> = {
  "-deleted_at": "最近删除",
  deleted_at: "最早删除",
};

const WINDOWS = [
  { key: "24h", label: "最近 24 小时", ms: 86_400_000 },
  { key: "7d", label: "最近 7 天", ms: 7 * 86_400_000 },
  { key: "30d", label: "最近 30 天", ms: 30 * 86_400_000 },
] as const;

const CLEARED: Partial<TrashSearch> = { kind: undefined, q: undefined, from: undefined };

/** The list query of the URL state. */
export const listQuery = (search: TrashSearch): TrashListQuery => ({
  ...(search.kind ? { kind: search.kind } : {}),
  ...(search.q ? { q: search.q } : {}),
  ...(search.from ? { deleted_at_from: search.from } : {}),
  sort: [search.sort ?? "-deleted_at"],
  page: search.page ?? 1,
  page_size: PAGE_SIZE,
});

const keyOf = (entry: Pick<TrashEntry, "kind" | "id">) => `${entry.kind}:${entry.id}`;

type Outcome =
  | { readonly action: "restore"; readonly results: RestoreResult[]; readonly entries: readonly TrashEntry[] }
  | { readonly action: "purge"; readonly results: PurgeResult[]; readonly entries: readonly TrashEntry[] };

export function TrashPage() {
  const { gameId } = route.useParams();
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const { message } = App.useApp();
  const entries = useTrashEntries(gameId, listQuery(search));
  const rows = entries.data?.items ?? [];
  const selection = useSelection<TrashEntry>("trash", rows, keyOf);
  const restore = useRestoreTrash(gameId);
  const purge = usePurgeTrash(gameId);
  const [purging, setPurging] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const set = (patch: Partial<TrashSearch>, resetPage = true) =>
    void navigate({ search: (prev) => ({ ...prev, ...(resetPage ? { page: undefined } : {}), ...patch }) });
  const drawer = useDrawerHistory(
    search.open !== undefined,
    (next, options) =>
      void navigate({
        search: (prev) => ({ ...prev, open: next as TrashSearch["open"] }),
        replace: options.replace,
        state: options.drawer === undefined ? {} : { drawer: options.drawer },
      }),
  );

  // A result's `id` is the entry's object id; ids are unique across kinds (UUIDs), so the selection key is found by it.
  const settle = (picked: readonly TrashEntry[], failedIds: readonly string[]) =>
    selection.onChange(picked.filter((entry) => failedIds.includes(entry.id)).map(keyOf));
  const fail = (error: unknown) => void message.error(errorTitle(error));
  const doRestore = () => {
    const picked = selection.rows;
    restore.mutate(picked, {
      onSuccess: (results) => {
        setOutcome({ action: "restore", results, entries: picked });
        settle(
          picked,
          results.filter(isFailure).map((entry) => entry.id),
        );
      },
      onError: fail,
    });
  };
  const doPurge = () => {
    const picked = selection.rows;
    purge.mutate(picked, {
      onSuccess: (results) => {
        setPurging(false);
        setOutcome({ action: "purge", results, entries: picked });
        settle(
          picked,
          results.filter(isFailure).map((entry) => entry.id),
        );
      },
      onError: fail,
    });
  };

  const now = Date.now();
  const columns: ListColumn<TrashEntry>[] = [
    {
      key: "title",
      title: "标题",
      render: (_, row) => (
        <Flex gap="small" align="center">
          {/* 件与册都有缩略图（册取第一个有件的格）；没有时显示占位，标题因此对齐。 */}
          <ItemThumb gameId={gameId} thumbnail={row.thumbnail} product={undefined} alt={row.title} size={32} />
          <Typography.Text strong>{row.title}</Typography.Text>
        </Flex>
      ),
    },
    { key: "kind", title: "种类", nowrap: true, render: (_, row) => <DictTag dict={TRASH_KIND} value={row.kind} /> },
    {
      key: "deleted_at",
      title: "删除时间",
      nowrap: true,
      render: (_, row) => (
        <Tooltip title={formatAbsolute(row.deleted_at)}>
          <span>{formatRelative(row.deleted_at, now)}</span>
        </Tooltip>
      ),
    },
  ];
  const chips: FilterChip[] = [
    ...(search.q ? [{ key: "q", label: `标题：${search.q}`, onClose: () => set({ q: undefined }) }] : []),
    ...(search.kind
      ? [
          {
            key: "kind",
            label: `种类：${search.kind.map((k) => TRASH_KIND[k].title).join("、")}`,
            onClose: () => set({ kind: undefined }),
          },
        ]
      : []),
    ...(search.from
      ? [{ key: "from", label: `删除于 ${formatAbsolute(search.from)} 之后`, onClose: () => set({ from: undefined }) }]
      : []),
  ];

  let body: ReactNode;
  if (entries.isError) body = <Alert type="error" showIcon title={errorTitle(entries.error)} />;
  else if (!entries.isPending && entries.data.total === 0)
    body =
      chips.length > 0 ? (
        <Empty description="没有符合条件的已删除项">
          <Button onClick={() => set(CLEARED)}>清除筛选</Button>
        </Empty>
      ) : (
        <Empty description="回收站是空的：删除的件和册会放在这里，可以恢复" />
      );
  else
    body = (
      <ListTable<TrashEntry>
        dataSource={rows}
        total={entries.data?.total ?? 0}
        loading={entries.isPending}
        columns={columns}
        rowKey={keyOf}
        widthKey={`${gameId}:trash`}
        // Only items have a detail; an album row is selected, not opened.
        onRowClick={(row) => (row.kind === "ITEM" ? drawer.openFromList(`item:${row.id}`) : undefined)}
        selection={selection}
        page={{ current: search.page ?? 1, pageSize: PAGE_SIZE, onChange: (next) => set({ page: next }, false) }}
      />
    );

  const restoreBlocked = batchBlocked(
    selection.rows.map((row) => row.actions.restore),
    MAX_TRASH_BATCH,
  );
  const purgeBlocked = batchBlocked(
    selection.rows.map((row) => row.actions.purge),
    MAX_TRASH_BATCH,
  );
  const nameOf = (id: string) => {
    const entry = outcome?.entries.find((e) => e.id === id);
    return entry === undefined ? id : `${TRASH_KIND[entry.kind].title}「${entry.title}」`;
  };

  return (
    <PageContainer surface title="回收站">
      <Flex vertical gap="small">
        <Toolbar
          search={{
            value: search.q ?? "",
            placeholder: "搜索标题",
            onSearch: (q) => set({ q: q === "" ? undefined : q }),
          }}
          filters={
            <>
              <Select<string[]>
                aria-label="种类"
                mode="multiple"
                allowClear
                placeholder="种类"
                style={{ minWidth: 120 }}
                value={search.kind ? [...search.kind] : []}
                options={TRASH_KINDS.map((k) => ({ value: k, label: TRASH_KIND[k].title }))}
                onChange={(next) => set({ kind: next.length === 0 ? undefined : (next as TrashSearch["kind"]) })}
              />
              <Select<string>
                aria-label="删除时间"
                allowClear
                placeholder="删除时间"
                style={{ minWidth: 140 }}
                value={null}
                options={WINDOWS.map((w) => ({ value: w.key, label: w.label }))}
                onChange={(key) => {
                  const window = WINDOWS.find((w) => w.key === key);
                  set({ from: window ? new Date(Date.now() - window.ms).toISOString() : undefined });
                }}
              />
            </>
          }
          sort={
            <Select
              aria-label="排序"
              style={{ width: 120 }}
              value={search.sort ?? "-deleted_at"}
              options={SORTS.map((sort) => ({ value: sort, label: SORT_TITLE[sort] }))}
              onChange={(next) => set({ sort: next === "-deleted_at" ? undefined : next })}
            />
          }
        />
        <FilterChips chips={chips} onClearAll={() => set(CLEARED)} />
        {body}
      </Flex>
      <BatchBar count={selection.keys.length} onClear={selection.clear}>
        <Tooltip title={restoreBlocked}>
          <span>
            <Button
              icon={<UndoOutlined />}
              disabled={restoreBlocked !== null}
              loading={restore.isPending}
              onClick={doRestore}
            >
              恢复
            </Button>
          </span>
        </Tooltip>
        <Tooltip title={purgeBlocked}>
          <span>
            <Button danger icon={<DeleteOutlined />} disabled={purgeBlocked !== null} onClick={() => setPurging(true)}>
              永久清除
            </Button>
          </span>
        </Tooltip>
      </BatchBar>
      {purging ? (
        <PurgeDialog
          count={selection.keys.length}
          loading={purge.isPending}
          onConfirm={doPurge}
          onCancel={() => setPurging(false)}
        />
      ) : null}
      <BatchOutcome<RestoreResult>
        title={outcome?.action === "purge" ? "永久清除结果" : "恢复结果"}
        results={outcome?.results ?? null}
        nameOf={nameOf}
        detail={(entry) =>
          entry.output !== undefined && entry.output.cleared_cells.length > 0 ? (
            <ClearedCells gameId={gameId} albumId={entry.id} cleared={entry.output.cleared_cells} />
          ) : null
        }
        onClose={() => setOutcome(null)}
      />
      <ObjectDrawer gameId={gameId} openRef={search.open} history={drawer} />
    </PageContainer>
  );
}
