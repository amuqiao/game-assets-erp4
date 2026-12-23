import { Link } from "@tanstack/react-router";
import { Alert, Button, Flex, Modal, Select, Table, Typography } from "antd";
import { useState } from "react";
import { api, errorTitle, unwrap } from "../../api/client.ts";
import { type CellChange, useAlbum, useAlbumCells, useAlbums, useSetAlbumCells } from "../../api/queries/albums.ts";
import type { Combination } from "../../api/queries/audio-workspace.ts";

export function ApplyDialog({
  gameId,
  combination,
  contractDigest,
  onClose,
}: {
  readonly gameId: string;
  readonly combination: Combination;
  readonly contractDigest: string | undefined;
  readonly onClose: () => void;
}) {
  const albums = useAlbums(gameId, { page: 1, page_size: 200, state: ["DRAFT"] });
  const [albumId, setAlbumId] = useState<string>();
  return (
    <Modal open title={`应用「${combination.name}」到素材册草稿`} width={760} footer={null} onCancel={onClose}>
      <Flex vertical gap="middle">
        <Typography.Paragraph type="secondary">
          只替换组合中明确选定的声音。请先检查目标册及前后差异，其他素材保持原样。
        </Typography.Paragraph>
        <Select
          aria-label="目标素材册草稿"
          placeholder="选择目标素材册草稿"
          loading={albums.isPending}
          value={albumId}
          options={albums.data?.items.map((a) => ({ label: a.name, value: a.id })) ?? []}
          onChange={setAlbumId}
          style={{ width: "100%" }}
        />
        {albums.isError && <Alert type="error" showIcon title={errorTitle(albums.error)} />}
        {albumId && (
          <ApplyPreview
            key={albumId}
            gameId={gameId}
            albumId={albumId}
            combination={combination}
            contractDigest={contractDigest}
          />
        )}
      </Flex>
    </Modal>
  );
}

function ApplyPreview({
  gameId,
  albumId,
  combination,
  contractDigest,
}: {
  readonly gameId: string;
  readonly albumId: string;
  readonly combination: Combination;
  readonly contractDigest: string | undefined;
}) {
  const album = useAlbum(gameId, albumId);
  const cells = useAlbumCells(gameId, albumId);
  const preflight = useSetAlbumCells(gameId, albumId, true);
  const apply = useSetAlbumCells(gameId, albumId);
  const [checked, setChecked] = useState<{ changes: CellChange[]; review: string; complete: string }>();
  const [applied, setApplied] = useState<{ consistent: boolean }>();
  const [localError, setLocalError] = useState<unknown>();
  const matchesContract =
    contractDigest !== undefined && album.data?.album.manifest?.contract_digest === contractDigest;
  const audioSnapshot = (snapshot: NonNullable<typeof cells.data>, replacing: readonly CellChange[] = []) =>
    JSON.stringify(
      snapshot.cells
        .filter((c) => c.product_id === "audio")
        .map((c) => ({
          key: album.data?.album.slots.find((s) => s.id === c.slot_id)?.target ?? c.slot_id,
          item_id: replacing.find((r) => r.cell_id === c.id)?.item_id ?? c.item?.id ?? null,
        }))
        .sort((a, b) => a.key.localeCompare(b.key)),
    );
  const changes: CellChange[] = [];
  const missing: string[] = [];
  const rows = combination.choices.map((choice) => {
    const slot = album.data?.album.slots.find((s) => s.target === choice.key);
    const cell = cells.data?.cells.find((c) => c.slot_id === slot?.id && c.product_id === "audio");
    if (!cell) missing.push(choice.key);
    else if (cell.item?.id !== choice.item_id)
      changes.push({ cell_id: cell.id, expected_item_id: cell.item?.id ?? null, item_id: choice.item_id });
    return {
      key: choice.key,
      before: cell?.item && !cell.item.purged ? cell.item.title : "未选",
      after: choice.item_id,
      changed: cell?.item?.id !== choice.item_id,
    };
  });
  const error = localError ?? album.error ?? cells.error ?? preflight.error ?? apply.error;
  return (
    <Flex vertical gap="middle">
      {error && <Alert type="error" showIcon title={errorTitle(error)} />}
      {!matchesContract && (
        <Alert showIcon type="warning" title="目标册未使用当前音频交付合同，不能换入。请选择合同一致的素材册草稿。" />
      )}
      <Table
        size="small"
        rowKey="key"
        dataSource={rows}
        loading={album.isPending || cells.isPending}
        pagination={false}
        columns={[
          { title: "声音用途", dataIndex: "key" },
          { title: "当前", dataIndex: "before" },
          {
            title: "将选用",
            render: (_, row) =>
              row.changed ? (
                <Typography.Text copyable={{ text: row.after }}>{row.after.slice(-8)}</Typography.Text>
              ) : (
                "保持原样"
              ),
          },
        ]}
      />
      {missing.length > 0 && <Alert type="warning" title={`目标册找不到这些用途：${missing.join("、")}`} showIcon />}
      {checked && (
        <Alert
          type="success"
          showIcon
          title="预检通过，确认后一次写入全部变更"
          description="最终发布前仍需检查全套声音和最新审核结果。"
        />
      )}
      {applied ? (
        <Alert
          type={applied.consistent ? "success" : "warning"}
          showIcon
          title={
            applied.consistent
              ? "选件已写入草稿，全套音频与预检一致"
              : "选定项已写入，但其他声音发生变化，请重新试听并核对完整组合"
          }
          description={
            <Link to="/games/$gameId/albums/$albumId" params={{ gameId, albumId }}>
              打开素材册，核对完整音频并审核发布
            </Link>
          }
        />
      ) : (
        <Flex gap="small">
          <Button
            disabled={!cells.data || !matchesContract || missing.length > 0 || changes.length === 0}
            loading={preflight.isPending}
            onClick={() => {
              const frozen = changes.map((c) => ({ ...c }));
              void preflight
                .mutateAsync(frozen)
                .then(() => {
                  if (cells.data)
                    setChecked({
                      changes: frozen,
                      review: cells.data.review_digest,
                      complete: audioSnapshot(cells.data, frozen),
                    });
                })
                .catch(() => undefined);
            }}
          >
            预检 {changes.length} 项变更
          </Button>
          <Button
            type="primary"
            disabled={!checked || checked.review !== cells.data?.review_digest}
            loading={apply.isPending}
            onClick={() => {
              if (checked)
                void apply
                  .mutateAsync(checked.changes)
                  .then(async () => {
                    const after = unwrap(
                      await api.GET("/api/games/{game_id}/albums/{album_id}/cells", {
                        params: { path: { game_id: gameId, album_id: albumId } },
                      }),
                    );
                    const latest = unwrap(
                      await api.GET("/api/games/{game_id}/albums/{album_id}", {
                        params: { path: { game_id: gameId, album_id: albumId } },
                      }),
                    );
                    setApplied({
                      consistent:
                        latest.manifest?.contract_digest === contractDigest &&
                        audioSnapshot(after) === checked.complete,
                    });
                  })
                  .catch(setLocalError);
            }}
          >
            确认应用到草稿
          </Button>
        </Flex>
      )}
    </Flex>
  );
}
