import { Link } from "@tanstack/react-router";
import { Alert, App, Button, Flex, Input, Modal, Segmented, Table, Typography } from "antd";
import { useState } from "react";
import { errorTitle } from "../../api/client.ts";
import type { AudioCue, Direction } from "../../api/queries/audio-workspace.ts";
import { useProducts } from "../../api/queries/games.ts";
import { type ItemRow, useItemSearch } from "../../api/queries/items.ts";
import { ConformDialog } from "./conform-dialog.tsx";
import { SlotImport } from "./slot-import.tsx";

export function CellEditor({
  gameId,
  cue,
  direction,
  occupied,
  protectedIds,
  busy,
  onClose,
  onSave,
  onListen,
  initialSource,
  stop,
  spec,
}: {
  readonly gameId: string;
  readonly cue: AudioCue;
  readonly direction: Direction;
  readonly protectedIds: ReadonlyMap<string, string>;
  readonly occupied: readonly string[];
  readonly busy: boolean;
  readonly spec?: Record<string, unknown> | undefined;
  readonly onClose: () => void;
  readonly initialSource: ItemRow | undefined;
  readonly stop: () => void;
  readonly onListen: (id: string, title: string) => void;
  readonly onSave: (brief: string, items: string[]) => Promise<void>;
}) {
  const cell = direction.cells.find((c) => c.key === cue.key);
  const [brief, setBrief] = useState(cell?.brief ?? cue.purpose);
  const [selected, setSelected] = useState<string[]>(cell?.items ?? []);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [conformSource, setConformSource] = useState<ItemRow | undefined>(initialSource);
  const [all, setAll] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<unknown>();
  const products = useProducts(gameId);
  const audioProduct = products.data?.items.find((p) => p.id === "audio");
  const usage = audioProduct?.attributes.find((a) => a.name === "production_usage");
  const items = useItemSearch(gameId, {
    product_id: "audio",
    page,
    page_size: 10,
    conditions: all ? [] : [{ attribute: "target_slot", op: "EQ", value: cue.key }],
    ...(search ? { q: search } : {}),
  });
  const { message } = App.useApp();
  return (
    <>
      <Modal
        open={!conformSource && !importing}
        title={`${direction.name} · ${cue.name}`}
        width={760}
        okText="保存设计与候选"
        confirmLoading={busy}
        onCancel={onClose}
        onOk={() => {
          setError(undefined);
          void onSave(brief, selected).catch(setError);
        }}
      >
        <Flex vertical gap="middle">
          <Typography.Text type="secondary">{cue.purpose}</Typography.Text>
          <Typography.Text strong>本项设计</Typography.Text>
          <Input.TextArea
            aria-label="本项设计描述"
            value={brief}
            onChange={(e) => setBrief(e.target.value)}
            rows={3}
            placeholder="具体音色、结构、参考及避免项。共同风格来自设计方向。"
          />
          <Flex gap="small" align="center" wrap>
            <Typography.Text strong>候选 {selected.length} 件</Typography.Text>
            <Segmented
              value={all ? "全部音源" : "本动作"}
              options={["本动作", "全部音源"]}
              onChange={(v) => {
                setAll(v === "全部音源");
                setPage(1);
              }}
            />
            <Input.Search
              aria-label="查找音频候选"
              placeholder={all ? "搜索全部音源" : "查找本用途音频"}
              onSearch={(v) => {
                setSearch(v);
                setPage(1);
              }}
              style={{ width: 210 }}
            />
            <Button
              disabled={!audioProduct?.importable}
              onClick={() => {
                stop();
                setImporting(true);
              }}
            >
              导入外部音频
            </Button>
            <Link to="/games/$gameId/production/new" params={{ gameId }} search={{ product: "audio" }}>
              新建音频生产
            </Link>
          </Flex>
          <Typography.Text type="secondary">
            取消勾选只解除关联，原件留在素材库。已收藏或组合使用中的候选需先解除引用。
          </Typography.Text>
          {items.isError && <Alert type="error" title={errorTitle(items.error)} showIcon />}
          <Table
            size="small"
            rowKey="id"
            dataSource={items.data?.items}
            loading={items.isPending}
            pagination={{
              current: page,
              pageSize: 10,
              total: items.data?.total ?? 0,
              onChange: setPage,
              showSizeChanger: false,
            }}
            rowSelection={{
              selectedRowKeys: selected,
              preserveSelectedRowKeys: true,
              onChange: (keys) =>
                setSelected((previous) => [
                  ...new Set([...previous.filter((id) => protectedIds.has(id)), ...keys.map(String)]),
                ]),
              getCheckboxProps: (item) => ({
                disabled:
                  item.attributes.target_slot !== cue.key || occupied.includes(item.id) || protectedIds.has(item.id),
              }),
            }}
            columns={[
              {
                title: "音频",
                dataIndex: "title",
                render: (title: string, item) => (
                  <Flex vertical>
                    <Typography.Text>{title}</Typography.Text>
                    {item.attributes.target_slot !== cue.key && (
                      <Typography.Text type="secondary">其他用途 · 规整后可加入「{cue.name}」</Typography.Text>
                    )}
                    {protectedIds.has(item.id) && (
                      <Typography.Text type="secondary">{protectedIds.get(item.id)}</Typography.Text>
                    )}
                    {occupied.includes(item.id) && (
                      <Typography.Text type="secondary">已关联其他设计方向</Typography.Text>
                    )}
                    <Typography.Text type="secondary">{String(item.attributes.description ?? "")}</Typography.Text>
                  </Flex>
                ),
              },
              {
                title: "试听与加工",
                width: 150,
                render: (_, item) => (
                  <Flex gap={4} wrap>
                    <Button size="small" onClick={() => onListen(item.id, item.title)}>
                      试听
                    </Button>
                    <Button
                      size="small"
                      disabled={!!usage && !item.attributes[usage.name]}
                      title={
                        usage && !item.attributes[usage.name] ? "原件未指定使用用途，请明确用途后重新导入" : undefined
                      }
                      onClick={() => {
                        stop();
                        setConformSource(item);
                      }}
                    >
                      规整
                    </Button>
                    <Link to="/games/$gameId/items/$itemId" params={{ gameId, itemId: item.id }}>
                      来源详情
                    </Link>
                  </Flex>
                ),
              },
              {
                title: "时长",
                width: 100,
                render: (_, item) =>
                  typeof item.attributes.duration_ms === "number" ? `${item.attributes.duration_ms} ms` : "未测",
              },
            ]}
          />
          {error !== undefined && <Alert type="error" title={errorTitle(error)} showIcon />}
        </Flex>
      </Modal>
      {conformSource && (
        <ConformDialog
          gameId={gameId}
          cue={cue}
          source={conformSource}
          missingUsage={!!usage && !conformSource.attributes[usage.name]}
          {...(spec ? { spec } : {})}
          onClose={() => (initialSource === conformSource ? onClose() : setConformSource(undefined))}
          onProduced={(id) => {
            setSelected((s) => [...new Set([...s, id])]);
            setConformSource(undefined);
            void items.refetch();
            void message.success("规整结果已加入候选，保存后检查交付资格");
          }}
        />
      )}
      {importing && audioProduct && (
        <SlotImport
          gameId={gameId}
          target={{ cue, direction }}
          directions={[direction]}
          type={typeof spec?.type === "string" ? spec.type : undefined}
          product={audioProduct}
          onClose={() => setImporting(false)}
          onLibrary={() => {
            setAll(true);
            setPage(1);
            setImporting(false);
          }}
          onAdded={async (item, _d, edit) => {
            setSelected((s) => [...new Set([...s, item.id])]);
            setImporting(false);
            if (edit) setConformSource(item);
            void items.refetch();
            void message.success("原声已入库，保存后加入本格候选");
          }}
        />
      )}
    </>
  );
}
