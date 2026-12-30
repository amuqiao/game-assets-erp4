import { Link } from "@tanstack/react-router";
import { Alert, Modal, Table, Typography } from "antd";
import { useState } from "react";
import { type AlbumCells, isStale, usePublishAlbum } from "../../api/queries/albums.ts";
import { useWriteFailure } from "./feedback.ts";
import { ReviewNotes } from "./review-notes.tsx";

/** 弹窗挂载时锁定已看见的审核内容，后续查询刷新不会替换它。 */
export function PublishDialog({
  gameId,
  albumId,
  cells,
  onJob,
  onClose,
}: {
  readonly gameId: string;
  readonly albumId: string;
  readonly cells: AlbumCells;
  readonly onJob: (jobId: string) => void;
  readonly onClose: () => void;
}) {
  const [review] = useState(() => ({ cells, key: crypto.randomUUID() }));
  const publish = usePublishAlbum(gameId, albumId);
  const fail = useWriteFailure();
  return (
    <Modal
      open
      title="发布前审核"
      okText="确认并生成发布包"
      confirmLoading={publish.isPending}
      onCancel={onClose}
      destroyOnHidden
      onOk={() =>
        publish.mutate(
          { kind: "RELEASE", reviewDigest: review.cells.review_digest, key: review.key },
          {
            onSuccess: (result) => {
              if (!("type" in result)) throw new Error("Release publishing did not return a job");
              onJob(result.id);
              onClose();
            },
            onError: (error) => {
              fail(error);
              if (isStale(error)) onClose();
            },
          },
        )
      }
    >
      <Alert
        type="info"
        showIcon
        title={`审核「${review.cells.review_album.name}」的 ${review.cells.cells.length} 个位置`}
        description="确认后开始生成发布包，任务成功后才完成发布。内容有变化时需要重新审核。"
      />
      <ReviewNotes cells={review.cells} />
      <Table
        size="small"
        rowKey="id"
        dataSource={review.cells.cells.map((cell, index) => ({ ...cell, position: index + 1 }))}
        pagination={{ pageSize: 10, showSizeChanger: false }}
        columns={[
          { title: "序号", dataIndex: "position", width: 60 },
          {
            title: "册位",
            render: (_, cell) =>
              review.cells.review_album.slots.find((slot) => slot.id === cell.slot_id)?.name ?? cell.slot_id,
          },
          { title: "产品", dataIndex: "product_id" },
          {
            title: "选择的件",
            render: (_, cell) => (
              <Typography.Text copyable={cell.item ? { text: cell.item.id } : false}>
                {cell.item === null ? (
                  cell.product_id === "audio" ? (
                    "静音（清除原声）"
                  ) : (
                    "留空（清除原资源）"
                  )
                ) : cell.item.purged ? (
                  "已清除的件"
                ) : (
                  <Link
                    to="/games/$gameId/items/$itemId"
                    params={{ gameId, itemId: cell.item.id }}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {cell.item.title}
                  </Link>
                )}
              </Typography.Text>
            ),
          },
        ]}
      />
    </Modal>
  );
}
