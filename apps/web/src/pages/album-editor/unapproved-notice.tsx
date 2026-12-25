// 册里含未采用素材时的提示与处理：一键移除涉及的格，或就地采用对应的素材。处理完由用户自己发布。
import { Alert, App, Button, Flex, Modal, Skeleton, Typography } from "antd";
import { useState } from "react";
import { errorTitle } from "../../api/client.ts";
import { type Album, type AlbumCells, useSetAlbumCells } from "../../api/queries/albums.ts";
import type { Product } from "../../api/queries/games.ts";
import { type ItemRow, useItemsByIds, useReviewItems } from "../../api/queries/items.ts";
import { ItemThumb } from "../../components/item/item-thumb.tsx";
import { StatusTag } from "../../components/status-tag.tsx";
import { ITEM_REVIEW } from "../../dicts/index.ts";
import { ActionButton } from "./action-button.tsx";
import { useWriteFailure } from "./feedback.ts";

/** 一次 `:set-cells` 最多改的格数（A12）。 */
const MAX_CHANGES = 200;

export function UnapprovedNotice({
  gameId,
  album,
  cells,
  products,
}: {
  readonly gameId: string;
  readonly album: Album;
  readonly cells: AlbumCells;
  readonly products: ReadonlyMap<string, Product>;
}) {
  const { message, modal } = App.useApp();
  const fail = useWriteFailure();
  const clear = useSetAlbumCells(gameId, album.id);
  const [adopting, setAdopting] = useState(false);
  const problems = cells.problems.filter((p) => p.unapproved_item_ids !== undefined);
  const ids = [...new Set(problems.flatMap((p) => p.unapproved_item_ids ?? []))];
  const blocked = new Set(problems.map((p) => p.cell_id));
  const changes = cells.cells.flatMap((cell) =>
    blocked.has(cell.id) && cell.item !== null
      ? [{ cell_id: cell.id, expected_item_id: cell.item.id, item_id: null }]
      : [],
  );
  const published = album.state === "PUBLISHED";
  // 每批全有或全无。中途失败时前面的批次已生效，重读后提示只剩余下的格。
  const clearAll = async () => {
    for (let at = 0; at < changes.length; at += MAX_CHANGES)
      await clear.mutateAsync(changes.slice(at, at + MAX_CHANGES));
  };
  const remove = () =>
    void modal.confirm({
      title: `移除 ${changes.length} 格里的件？`,
      content: "只清空这些格，素材和关卡仍留在素材库。换上新的件后才能发布。",
      okText: "移除",
      okButtonProps: { danger: true },
      onOk: () =>
        clearAll().then(
          () => void message.success(`已移除 ${changes.length} 格`),
          (error: unknown) => fail(error),
        ),
    });
  return (
    <>
      {problems.length === 0 ? null : (
        <Alert
          type="warning"
          showIcon
          title={`${problems.length} 格含未采用的素材`}
          description={
            published
              ? "已发布的内容不变。撤回为草稿后可以移除或换件，也可以重新采用这些素材。"
              : "移除、换件或采用这些素材后才能发布。右侧「未满足」可逐格定位。"
          }
          action={
            <Flex gap="small">
              <Button size="small" type="primary" onClick={() => setAdopting(true)}>
                采用素材
              </Button>
              <ActionButton size="small" danger state={album.actions.edit} loading={clear.isPending} onClick={remove}>
                一键移除
              </ActionButton>
            </Flex>
          }
        />
      )}
      {adopting ? (
        <AdoptDialog gameId={gameId} ids={ids} products={products} onClose={() => setAdopting(false)} />
      ) : null}
    </>
  );
}

function AdoptDialog({
  gameId,
  ids,
  products,
  onClose,
}: {
  readonly gameId: string;
  readonly ids: readonly string[];
  readonly products: ReadonlyMap<string, Product>;
  readonly onClose: () => void;
}) {
  const { message } = App.useApp();
  const items = useItemsByIds(gameId, ids);
  const review = useReviewItems(gameId);
  const [errors, setErrors] = useState<readonly { id: string; title: string; error?: string }[]>([]);
  const rows = [...(items.data?.values() ?? [])];
  const adoptable = rows.filter((row) => row.actions.review?.allowed);
  const adopt = (chosen: readonly ItemRow[]) =>
    review.mutate(
      { items: chosen, status: "APPROVED", tags: [], note: "" },
      {
        onSuccess: (result) => {
          const failed = result.filter((entry) => entry.error !== undefined);
          setErrors(failed);
          if (failed.length === 0) void message.success(`已采用 ${result.length} 件`);
        },
      },
    );
  return (
    <Modal
      open
      title="采用册里的素材"
      onCancel={onClose}
      footer={[
        <Button key="close" onClick={onClose}>
          关闭
        </Button>,
        <Button
          key="all"
          type="primary"
          disabled={adoptable.length === 0}
          loading={review.isPending}
          onClick={() => adopt(adoptable)}
        >
          全部采用（{adoptable.length}）
        </Button>,
      ]}
    >
      <Flex vertical gap="small">
        {errors.map((entry) => (
          <Alert key={entry.id} type="error" title={entry.title} description={entry.error} />
        ))}
        {ids.length === 0 ? (
          <Typography.Text type="secondary">都已采用。</Typography.Text>
        ) : items.isPending ? (
          <Skeleton active />
        ) : items.isError ? (
          <Alert type="error" showIcon title={errorTitle(items.error)} />
        ) : (
          <Flex vertical gap="small" role="list" aria-label="未采用的素材" style={{ maxHeight: 420, overflow: "auto" }}>
            {rows.map((row) => (
              <Flex key={row.id} role="listitem" gap="middle" align="center">
                <ItemThumb
                  gameId={gameId}
                  thumbnail={row.thumbnail}
                  product={products.get(row.product_id)}
                  alt={row.title}
                  size={64}
                  preview
                />
                <Flex vertical style={{ flex: 1, minWidth: 0 }}>
                  <Typography.Text strong>{row.title}</Typography.Text>
                  {row.review ? (
                    <StatusTag tone={ITEM_REVIEW[row.review.status].tone}>
                      {ITEM_REVIEW[row.review.status].title}
                    </StatusTag>
                  ) : null}
                  {row.review?.note ? <Typography.Text type="secondary">{row.review.note}</Typography.Text> : null}
                </Flex>
                {row.actions.review ? (
                  <ActionButton
                    size="small"
                    state={row.actions.review}
                    loading={review.isPending}
                    onClick={() => adopt([row])}
                  >
                    采用
                  </ActionButton>
                ) : null}
              </Flex>
            ))}
          </Flex>
        )}
      </Flex>
    </Modal>
  );
}
