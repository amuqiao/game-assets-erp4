// The editor header's actions (ADR-0036 册编辑): rename (A4), set slots (A6, its own dialog), 自动分配 (A14), withdraw
// (A9), publish (A8) and 导出 (A17). Each is enabled by `actions` — rename, set slots: the head's `edit`; allocate:
// the head's `allocate`; withdraw: the head's `withdraw`; publish and export: the cells' `publish` and `export` (they
// depend on the fill) — and shows the API's reason when it is not. A `412` means the album
// changed since it was read: it has been reread, and the viewer is told so.
import { useNavigate } from "@tanstack/react-router";
import { App, Flex, Form, Input, Modal, Typography } from "antd";
import { useState } from "react";
import {
  type Album,
  type AlbumCells,
  useCopyAlbum,
  usePublishAlbum,
  useRenameAlbum,
  useWithdrawAlbum,
} from "../../api/queries/albums.ts";
import type { Product } from "../../api/queries/games.ts";
import { ActionButton } from "./action-button.tsx";
import { useWriteFailure } from "./feedback.ts";
import { AllocateDialog, ExportDialog } from "./job-dialogs.tsx";
import { PublishDialog } from "./publish-dialog.tsx";
import { SlotsDialog } from "./slots-dialog.tsx";

export interface HeaderActionsProps {
  readonly gameId: string;
  readonly album: Album;
  readonly cells: AlbumCells;
  readonly products: readonly Product[];
  /** Previews the plan of an allocation Job. */
  readonly onPlan: (jobId: string) => void;
  /** Watches an export Job. */
  readonly onExport: (jobId: string) => void;
  readonly onPublish: (jobId: string) => void;
}

export function HeaderActions({ gameId, album, cells, products, onPlan, onExport, onPublish }: HeaderActionsProps) {
  const { message } = App.useApp();
  const fail = useWriteFailure();
  const navigate = useNavigate();
  const copy = useCopyAlbum(gameId);
  const publish = usePublishAlbum(gameId, album.id);
  const withdraw = useWithdrawAlbum(gameId, album.id);
  const [dialog, setDialog] = useState<"rename" | "slots" | "allocate" | "export" | "publish" | null>(null);
  const locked = !album.actions.edit.allowed && album.actions.edit.reason_code === "ALBUM_PUBLISHED";
  return (
    <Flex gap="small" wrap align="center">
      {locked ? (
        <Typography.Text type="secondary">已锁定，复制为草稿后可编辑</Typography.Text>
      ) : (
        <>
          <ActionButton state={album.actions.edit} onClick={() => setDialog("rename")}>
            改名
          </ActionButton>
          <ActionButton state={album.actions.edit} onClick={() => setDialog("slots")}>
            设置册位
          </ActionButton>
        </>
      )}
      {(!locked || album.actions.allocate.allowed) && (
        <ActionButton state={album.actions.allocate} onClick={() => setDialog("allocate")}>
          自动分配
        </ActionButton>
      )}
      <ActionButton
        state={album.actions.withdraw}
        loading={withdraw.isPending}
        onClick={() =>
          withdraw.mutate(undefined, { onSuccess: () => void message.success("已撤回为草稿"), onError: fail })
        }
      >
        撤回
      </ActionButton>
      {(!locked || cells.actions.publish.allowed) && (
        <ActionButton
          type="primary"
          state={cells.actions.publish}
          loading={publish.isPending}
          onClick={() => {
            if (album.release_formats.length > 0) setDialog("publish");
            else
              publish.mutate({ kind: "GENERIC" }, { onSuccess: () => void message.success("发布完成"), onError: fail });
          }}
        >
          发布
        </ActionButton>
      )}
      <ActionButton
        type={cells.actions.export.allowed && !cells.actions.publish.allowed ? "primary" : "default"}
        state={cells.actions.export}
        onClick={() => setDialog("export")}
      >
        导出
      </ActionButton>
      <ActionButton
        state={album.actions.copy}
        loading={copy.isPending}
        onClick={() =>
          copy.mutate(
            { albumId: album.id },
            {
              onSuccess: (draft) =>
                void navigate({
                  to: "/games/$gameId/albums/$albumId",
                  params: { gameId, albumId: draft.id },
                  search: {},
                }),
              onError: fail,
            },
          )
        }
      >
        复制为草稿
      </ActionButton>
      {dialog === "publish" ? (
        <PublishDialog
          gameId={gameId}
          albumId={album.id}
          cells={cells}
          onJob={onPublish}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === "rename" ? <RenameDialog gameId={gameId} album={album} onClose={() => setDialog(null)} /> : null}
      {dialog === "slots" ? (
        <SlotsDialog gameId={gameId} album={album} products={products} onClose={() => setDialog(null)} />
      ) : null}
      {dialog === "allocate" ? (
        <AllocateDialog
          gameId={gameId}
          album={album}
          products={products}
          onPlan={onPlan}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === "export" ? (
        <ExportDialog
          gameId={gameId}
          albumId={album.id}
          exporter={album.exporter}
          contract={Boolean(album.manifest?.contract_digest)}
          releaseFormats={album.release_formats}
          archiveFormats={album.archives.map((archive) => archive.format)}
          slots={album.slots}
          onExport={onExport}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </Flex>
  );
}

function RenameDialog({ gameId, album, onClose }: { gameId: string; album: Album; onClose: () => void }) {
  const { message } = App.useApp();
  const fail = useWriteFailure();
  const rename = useRenameAlbum(gameId, album.id);
  const [form] = Form.useForm<{ name: string }>();
  const submit = async () => {
    const { name } = await form.validateFields();
    rename.mutate(name.trim(), {
      onSuccess: () => {
        void message.success("已改名");
        onClose();
      },
      onError: fail,
    });
  };
  return (
    <Modal
      open
      title="改名"
      okText="保存"
      confirmLoading={rename.isPending}
      onOk={() => void submit()}
      onCancel={onClose}
      destroyOnHidden
    >
      <Form form={form} layout="vertical" initialValues={{ name: album.name }}>
        <Form.Item label="名称" name="name" rules={[{ required: true, whitespace: true, message: "请填写名称" }]}>
          <Input maxLength={80} />
        </Form.Item>
      </Form>
    </Modal>
  );
}
