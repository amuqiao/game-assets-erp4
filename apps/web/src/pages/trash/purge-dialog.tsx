// 永久清除's confirmation (ADR-0020 §3: the confirmation text is the front end's, never sent): the purge runs only once
// the confirmation word is typed exactly.
import { Input, Modal, Typography } from "antd";
import { useState } from "react";

export const CONFIRM_WORD = "永久清除";

export function PurgeDialog({
  count,
  loading,
  onConfirm,
  onCancel,
}: {
  readonly count: number;
  readonly loading: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}) {
  const [typed, setTyped] = useState("");
  return (
    <Modal
      open
      title={`永久清除 ${count} 项？`}
      okText="永久清除"
      okButtonProps={{ danger: true, disabled: typed !== CONFIRM_WORD, loading }}
      cancelText="不清除"
      onOk={onConfirm}
      onCancel={onCancel}
    >
      <Typography.Paragraph>清除后无法恢复；操作记录仍保留。仍被引用的项会失败并说明原因。</Typography.Paragraph>
      <Typography.Paragraph>
        输入「<Typography.Text strong>{CONFIRM_WORD}</Typography.Text>」确认：
      </Typography.Paragraph>
      <Input aria-label="确认文字" value={typed} onChange={(event) => setTyped(event.target.value)} autoFocus />
    </Modal>
  );
}
