import { Alert, Form, Input, Modal } from "antd";
import { useState } from "react";
import { errorTitle } from "../../api/client.ts";
import type { Direction } from "../../api/queries/audio-workspace.ts";

export function DirectionEditor({
  direction,
  busy,
  onSave,
  onClose,
}: {
  readonly direction?: Direction;
  readonly busy: boolean;
  readonly onSave: (direction: Direction) => Promise<void>;
  readonly onClose: () => void;
}) {
  const [form] = Form.useForm<{ name: string; style: string }>();
  const [error, setError] = useState<unknown>();
  return (
    <Modal
      open
      title={direction ? "编辑设计方向" : "新建设计方向"}
      okText="保存方向"
      confirmLoading={busy}
      onCancel={onClose}
      onOk={() => {
        void form
          .validateFields()
          .then((v) =>
            onSave({
              id: direction?.id ?? crypto.randomUUID(),
              name: v.name.trim(),
              style: v.style.trim(),
              cells: direction?.cells ?? [],
            }),
          )
          .catch(setError);
      }}
    >
      <Form form={form} layout="vertical" {...(direction ? { initialValues: direction } : {})}>
        <Form.Item name="name" label="方向名称" rules={[{ required: true, whitespace: true }]}>
          <Input placeholder="如木质玩具、软胶履带" maxLength={80} />
        </Form.Item>
        <Form.Item name="style" label="共同声音风格" rules={[{ required: true, whitespace: true }]}>
          <Input.TextArea rows={4} placeholder="材质、情绪、节奏、参考和应避免的声音" />
        </Form.Item>
      </Form>
      {error !== undefined && <Alert showIcon type="error" title={errorTitle(error)} />}
    </Modal>
  );
}
