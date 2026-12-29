import { InboxOutlined } from "@ant-design/icons";
import { Alert, Button, Flex, Form, Input, Modal, Select, Typography, Upload } from "antd";
import { useState } from "react";
import { errorTitle } from "../../api/client.ts";
import type { AudioCue, Direction } from "../../api/queries/audio-workspace.ts";
import type { useProducts } from "../../api/queries/games.ts";
import { type ImportResult, useImportItem } from "../../api/queries/items.ts";
import { fileForImport } from "../../components/item/import-dialog.tsx";
import { formatBytes } from "../../lib/format.ts";

export type SlotTarget = { cue: AudioCue; direction: Direction; file?: File | undefined };
type Product = NonNullable<ReturnType<typeof useProducts>["data"]>["items"][number];

export function SlotImport({
  gameId,
  target,
  product,
  directions,
  type,
  onClose,
  onAdded,
  onLibrary,
}: {
  gameId: string;
  target: SlotTarget;
  product: Product;
  directions: Direction[];
  type: string | undefined;
  onClose: () => void;
  onAdded: (item: ImportResult["item"], direction: Direction, edit: boolean) => Promise<void>;
  onLibrary: (direction: Direction) => void;
}) {
  const { cue } = target;
  const [direction, setDirection] = useState(target.direction);
  const [file, setFile] = useState(target.file);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [stored, setStored] = useState<ImportResult["item"]>();
  const mutation = useImportItem(gameId);
  const [form] = Form.useForm<{ name: string; description: string; origin: string; production_usage: string }>();
  const attr = (key: string) => product.attributes.find((a) => a.name === key);
  const fileName = (file?: File) =>
    (file?.name.replace(/\.[^.]+$/, "") || cue.name).slice(0, attr("name")?.constraints.max_length);
  const limit = product.media.max_bytes;
  const invalid = !type
    ? "尚未读取到此动作的音频类型"
    : file && !product.media.content.includes(fileForImport(file, product.media.content).type)
      ? "文件类型不受支持"
      : file && limit && file.size > limit
        ? `文件上限为 ${formatBytes(limit)}`
        : null;
  async function submit(edit: boolean) {
    if (!file || !type || invalid || busy) return;
    const values = await form.validateFields().catch(() => null);
    if (!values) return;
    setBusy(true);
    setError(undefined);
    try {
      const item =
        stored ??
        (
          await mutation.mutateAsync({
            productId: product.id,
            attributes: { ...values, type, target_slot: cue.key },
            file: fileForImport(file, product.media.content),
            importKey: key,
          })
        ).item;
      if (item.deleted_at) throw new Error("原件在回收站，请先恢复");
      setStored(item);
      await onAdded(item, direction, edit);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  const required = [{ required: true, whitespace: true, message: "请填写此项" }];
  return (
    <Modal
      open
      title={`导入音频 · ${cue.name}`}
      onCancel={onClose}
      closable={!busy}
      mask={{ closable: !busy }}
      keyboard={!busy}
      footer={
        <Flex gap="small" justify="end">
          <Button style={{ marginRight: "auto" }} disabled={busy || !!stored} onClick={() => onLibrary(direction)}>
            从素材库选择
          </Button>
          <Button disabled={!file || !!invalid || busy} onClick={() => void submit(false)}>
            仅导入
          </Button>
          <Button type="primary" disabled={!file || !!invalid} loading={busy} onClick={() => void submit(true)}>
            导入并编辑
          </Button>
        </Flex>
      }
    >
      <Flex gap="small" vertical>
        <Typography.Text type="secondary">
          {cue.key} · {type} · 保留完整原声，加入候选后不改变当前选用。
        </Typography.Text>
        <Select
          aria-label="导入到设计方向"
          disabled={busy || !!stored}
          value={direction.id}
          options={directions.map((d) => ({ value: d.id, label: d.name }))}
          onChange={(id) => {
            const d = directions.find((v) => v.id === id);
            if (d) setDirection(d);
          }}
        />
        <Upload.Dragger
          disabled={busy || !!stored}
          maxCount={1}
          accept={product.media.content.join(",")}
          fileList={file ? [{ uid: "source", name: file.name, status: "done" }] : []}
          beforeUpload={(f) => {
            setFile(f);
            setKey(crypto.randomUUID());
            setError(undefined);
            form.setFieldValue("name", fileName(f));
            return false;
          }}
          onRemove={() => setFile(undefined)}
        >
          <InboxOutlined style={{ fontSize: 26, color: "#2467c6" }} />
          <div>点击或拖入一个音频文件</div>
          <Typography.Text type="secondary">{product.media.content.join(" · ")}</Typography.Text>
        </Upload.Dragger>
        <Form
          form={form}
          layout="vertical"
          disabled={busy || !!stored}
          initialValues={{ name: fileName(file), description: cue.purpose }}
        >
          <Form.Item label="名称" name="name" rules={required}>
            <Input maxLength={attr("name")?.constraints.max_length} />
          </Form.Item>
          <Form.Item label="描述" name="description" rules={required}>
            <Input maxLength={attr("description")?.constraints.max_length} />
          </Form.Item>
          <Form.Item label="来源" name="origin" rules={required}>
            <Input placeholder="例如自录、素材库名称或来源网址" maxLength={attr("origin")?.constraints.max_length} />
          </Form.Item>
          <Form.Item label="使用用途" name="production_usage" rules={required}>
            <Select
              options={attr("production_usage")?.enum_values?.map((v) => ({ value: v.value, label: v.title })) ?? []}
            />
          </Form.Item>
        </Form>
        {invalid && <Alert type="warning" title={invalid} />}
        {!!error && (
          <Alert
            type="error"
            title={errorTitle(error)}
            description={stored ? "原声已入库，关联未完成。可重试关联或从素材库选择原件。" : undefined}
          />
        )}
      </Flex>
    </Modal>
  );
}
