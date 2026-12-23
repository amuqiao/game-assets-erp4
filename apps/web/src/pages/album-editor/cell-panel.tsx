// The selected cell's panel (ADR-0032 §3 编辑器: the right-hand panel; ADR-0036 册编辑): where the cell is, the item it
// holds (take out), and its candidates (A19: live items of the cell's product not yet in this album, best first,
// searchable) to put in or to replace with. Every write is A12 `:set-cells` with the item the cell held when read
// (`expected_item_id`); a refusal lists each conflicting cell with its reason (`conflicts[]`), and the cells are
// reread. Whether the album can be changed at all is `actions.edit` of the head. A cell holding an item offers 「试玩」
// (the shared play button), enabled by the item's own `actions.play` (I4).
import type { components } from "@erp4/api-types";
import { Link } from "@tanstack/react-router";
import { Alert, App, Empty, Flex, Input, Pagination, Skeleton, Typography, theme } from "antd";
import { type ReactNode, useState } from "react";
import { ApiError, errorTitle } from "../../api/client.ts";
import { type Cell, type CellConflict, useAlbumCandidates, useSetAlbumCells } from "../../api/queries/albums.ts";
import type { Product } from "../../api/queries/games.ts";
import { type GradeLadder, type ItemRow, useGradeLadder, useItem } from "../../api/queries/items.ts";
import { usePlaySession } from "../../api/queries/play.ts";
import { GradeTag, ItemThumb } from "../../components/item/item-thumb.tsx";
import { PlayButton } from "../../components/play/play-host-button.tsx";
import { StatusTag } from "../../components/status-tag.tsx";
import { CELL_CONFLICT_REASON, ITEM_MARKS } from "../../dicts/index.ts";
import { ActionButton } from "./action-button.tsx";
import type { CellPlace } from "./model.ts";

type ActionState = components["schemas"]["ActionState"];

export const CANDIDATE_PAGE_SIZE = 5;

export interface CellPanelProps {
  readonly gameId: string;
  readonly albumId: string;
  readonly place: CellPlace;
  readonly product: Product | undefined;
  readonly edit: ActionState;
  /** 「#3 名称 · 第 2 格」 of any cell of the album, for the conflicts. */
  readonly locate: (cellId: string) => string;
}

export function CellPanel({ gameId, albumId, place, product, edit, locate }: CellPanelProps) {
  const { token } = theme.useToken();
  const { message, modal } = App.useApp();
  const { cell, row, position } = place;
  const ladder = useGradeLadder(gameId, cell.product_id).data;
  const preview = useSetAlbumCells(gameId, albumId, true);
  const setCells = useSetAlbumCells(gameId, albumId);
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [refusal, setRefusal] = useState<{ title: string; conflicts: readonly CellConflict[] } | null>(null);
  const candidates = useAlbumCandidates(
    gameId,
    albumId,
    {
      product_id: cell.product_id,
      slot_id: row.slot.id,
      ...(q === "" ? {} : { q }),
      page,
      page_size: CANDIDATE_PAGE_SIZE,
    },
    edit.allowed,
  );

  const showError = (error: unknown) =>
    void message.error(
      error instanceof ApiError && error.errors.length
        ? error.errors.map((e) => e.message).join("、")
        : errorTitle(error),
    );
  const inspect = (candidate: ItemRow) => {
    preview.mutate([{ cell_id: cell.id, expected_item_id: cell.item?.id ?? null, item_id: candidate.id }], {
      onError: showError,
      onSuccess: ({ sources }) => {
        modal.info({
          title: "换件预演",
          okText: "关闭",
          content: (
            <Flex vertical gap="small">
              <Typography.Text>{locate(cell.id)}</Typography.Text>
              <Typography.Text>
                {cell.item === null ? "空格" : cell.item.purged ? "已清除的件" : cell.item.title} → {candidate.title}
              </Typography.Text>
              {sources.map((s) => {
                const title = product?.sources.find((source) => source.role === s.role)?.title ?? s.role;
                const label = s.position === null ? title : `${title} #${s.position + 1}`;
                const action =
                  s.before_item_id === s.after_item_id
                    ? "复用"
                    : !s.before_item_id
                      ? "新增"
                      : !s.after_item_id
                        ? "移除"
                        : "替换";
                return (
                  <Typography.Text key={JSON.stringify([s.role, s.position])}>
                    {label} · {action}
                  </Typography.Text>
                );
              })}
              <Typography.Text type="secondary">本次仅检查选件，未修改草稿。</Typography.Text>
            </Flex>
          ),
        });
      },
    });
  };

  const write = (itemId: string | null, done: string) => {
    setRefusal(null);
    setCells.mutate([{ cell_id: cell.id, expected_item_id: cell.item?.id ?? null, item_id: itemId }], {
      onSuccess: () => void message.success(done),
      onError: (error) => {
        if (error instanceof ApiError && error.conflicts.length > 0)
          setRefusal({ title: error.title, conflicts: error.conflicts });
        else showError(error);
      },
    });
  };

  return (
    <Flex vertical gap="middle" aria-label="选中的格" role="region">
      <Flex vertical gap={2}>
        <Typography.Text strong>
          <Typography.Text type="secondary">#{row.index + 1}</Typography.Text> {row.slot.name} · 第 {position + 1} 格
        </Typography.Text>
        <Typography.Text type="secondary">要求的产品：{product?.title ?? cell.product_id}</Typography.Text>
      </Flex>

      {refusal === null ? null : (
        <Alert
          type="error"
          showIcon
          title={refusal.title}
          description={
            <ul style={{ margin: 0, paddingInlineStart: token.paddingMD }}>
              {refusal.conflicts.map((conflict) => (
                <li key={`${conflict.cell_id}:${conflict.reason_code}`}>
                  {locate(conflict.cell_id)}：{CELL_CONFLICT_REASON[conflict.reason_code].title}
                </li>
              ))}
            </ul>
          }
        />
      )}

      <Flex vertical gap="small">
        <Typography.Text strong>当前的件</Typography.Text>
        <CurrentItem gameId={gameId} cell={cell} product={product} ladder={ladder} />
        {cell.item === null ? null : (
          <Flex gap="small">
            {edit.allowed && (
              <ActionButton state={edit} loading={setCells.isPending} onClick={() => write(null, "已移出")}>
                移出
              </ActionButton>
            )}
            {cell.item.purged ? null : <CellPlay key={cell.item.id} gameId={gameId} itemId={cell.item.id} />}
          </Flex>
        )}
      </Flex>

      {!edit.allowed ? (
        <Typography.Text type="secondary">{edit.reason}</Typography.Text>
      ) : (
        <Flex vertical gap="small">
          <Flex align="baseline" justify="space-between">
            <Typography.Text strong>候选</Typography.Text>
            {candidates.data ? <Typography.Text type="secondary">共 {candidates.data.total} 件</Typography.Text> : null}
          </Flex>
          <Input.Search
            aria-label="搜索候选"
            placeholder="名称或短码"
            allowClear
            onSearch={(value) => {
              setQ(value.trim());
              setPage(1);
            }}
          />
          {candidates.isPending ? (
            <Skeleton active paragraph={{ rows: 3 }} />
          ) : candidates.isError ? (
            <Alert type="error" showIcon title={errorTitle(candidates.error)} />
          ) : candidates.data.items.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有可放入的件" />
          ) : (
            <Flex vertical gap="small" role="list" aria-label="候选">
              {candidates.data.items.map((candidate) => (
                <Candidate
                  key={candidate.id}
                  gameId={gameId}
                  candidate={candidate}
                  product={product}
                  ladder={ladder}
                  action={
                    <Flex gap={4}>
                      <ActionButton
                        state={edit}
                        size="small"
                        loading={preview.isPending}
                        onClick={() => inspect(candidate)}
                      >
                        预演
                      </ActionButton>
                      <ActionButton
                        state={edit}
                        size="small"
                        loading={setCells.isPending}
                        onClick={() => write(candidate.id, cell.item === null ? "已放入" : "已替换")}
                      >
                        {cell.item === null ? "放入" : "替换"}
                      </ActionButton>
                    </Flex>
                  }
                />
              ))}
              {candidates.data.total > CANDIDATE_PAGE_SIZE ? (
                <Pagination
                  size="small"
                  simple
                  current={page}
                  pageSize={CANDIDATE_PAGE_SIZE}
                  total={candidates.data.total}
                  onChange={setPage}
                />
              ) : null}
            </Flex>
          )}
        </Flex>
      )}
    </Flex>
  );
}

/** 「试玩」 of the cell's item: its `actions.play` comes with the item itself (I4), read when the cell is selected. */
function CellPlay({ gameId, itemId }: { readonly gameId: string; readonly itemId: string }) {
  const item = useItem(gameId, itemId);
  const session = usePlaySession(gameId, item.data?.product_id ?? "");
  if (item.isError) return <Typography.Text type="danger">{errorTitle(item.error)}</Typography.Text>;
  if (item.data === undefined) return <Skeleton.Button active />;
  return <PlayButton item={item.data} action={item.data.actions.play} session={session} />;
}

type Ladder = GradeLadder | undefined;

function CurrentItem({
  gameId,
  cell,
  product,
  ladder,
}: {
  readonly gameId: string;
  readonly cell: Cell;
  readonly product: Product | undefined;
  readonly ladder: Ladder;
}) {
  const item = cell.item;
  if (item === null) return <Typography.Text type="secondary">这一格还是空的</Typography.Text>;
  return (
    <Flex vertical gap="small">
      {item.purged ? (
        <Typography.Text type="secondary">件已清除</Typography.Text>
      ) : (
        <Flex gap="small" align="center">
          <ItemThumb gameId={gameId} thumbnail={item.thumbnail} product={product} alt={item.title} size={64} preview />
          <Flex vertical gap={4} style={{ minWidth: 0 }}>
            <Typography.Text ellipsis={{ tooltip: item.title }}>{item.title}</Typography.Text>
            <Flex gap={4} wrap>
              <GradeTag grade={item.grade} ladder={ladder} />
              {item.recommended ? (
                <StatusTag tone={ITEM_MARKS.recommended.tone}>{ITEM_MARKS.recommended.title}</StatusTag>
              ) : null}
              {item.deleted_at === null ? null : (
                <StatusTag tone={ITEM_MARKS.deleted.tone}>{ITEM_MARKS.deleted.title}</StatusTag>
              )}
            </Flex>
          </Flex>
        </Flex>
      )}
      <Flex vertical gap={4}>
        <Typography.Text type="secondary">资源 ID</Typography.Text>
        <Typography.Text
          code
          copyable={{ text: item.id, tooltips: ["复制资源 ID", "已复制"] }}
          style={{ overflowWrap: "anywhere" }}
        >
          {item.purged ? (
            item.id
          ) : (
            <Link to="/games/$gameId/items/$itemId" params={{ gameId, itemId: item.id }}>
              {item.id}
            </Link>
          )}
        </Typography.Text>
      </Flex>
    </Flex>
  );
}

function Candidate({
  gameId,
  candidate,
  product,
  ladder,
  action,
}: {
  readonly gameId: string;
  readonly candidate: ItemRow;
  readonly product: Product | undefined;
  readonly ladder: Ladder;
  readonly action: ReactNode;
}) {
  return (
    <Flex role="listitem" aria-label={candidate.title} gap="small" align="center">
      <ItemThumb gameId={gameId} thumbnail={candidate.thumbnail} product={product} alt={candidate.title} size={40} />
      <Flex vertical gap={2} style={{ flex: 1, minWidth: 0 }}>
        <Typography.Text ellipsis={{ tooltip: candidate.title }}>{candidate.title}</Typography.Text>
        <Flex gap={4} wrap>
          <GradeTag grade={candidate.grade} ladder={ladder} />
          {candidate.recommended ? (
            <StatusTag tone={ITEM_MARKS.recommended.tone}>{ITEM_MARKS.recommended.title}</StatusTag>
          ) : null}
        </Flex>
      </Flex>
      {action}
    </Flex>
  );
}
