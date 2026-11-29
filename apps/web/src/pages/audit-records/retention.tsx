// The retention line under 操作记录's title (ADR-0021 §4): how long this game's records are kept (U3: forever by
// default, or 7–3650 days, deleted daily by a system schedule) and 「修改」, a dialog that replaces it (U4). Platform
// records — those without a game — are always kept, so the 平台 tab only says so.
import { App, Button, Form, InputNumber, Modal, Radio, Typography } from "antd";
import { useState } from "react";
import { ApiError, errorTitle } from "../../api/client.ts";
import { type AuditSettings, useAuditSettings, useSaveAuditSettings } from "../../api/queries/audit.ts";

export const RETENTION_MIN_DAYS = 7;
export const RETENTION_MAX_DAYS = 3650;

interface Draft {
  readonly forever: boolean;
  readonly days: number | null;
}

const words = (settings: AuditSettings): string =>
  settings.retention_days === null ? "永久保留" : `保留 ${settings.retention_days} 天`;

function RetentionDialog({
  gameId,
  settings,
  onClose,
}: {
  readonly gameId: string;
  readonly settings: AuditSettings;
  readonly onClose: () => void;
}) {
  const { message } = App.useApp();
  const save = useSaveAuditSettings(gameId);
  const [form] = Form.useForm<Draft>();
  const forever = Form.useWatch("forever", form) ?? settings.retention_days === null;
  const submit = (draft: Draft) =>
    save.mutate(
      { retention_days: draft.forever ? null : draft.days },
      {
        onSuccess: (saved) => {
          void message.success(`操作记录改为${words(saved)}`);
          onClose();
        },
        onError: (error) => {
          const field =
            error instanceof ApiError ? error.errors.find((e) => e.pointer === "/retention_days") : undefined;
          if (field) form.setFields([{ name: "days", errors: [field.message] }]);
          else void message.error(errorTitle(error));
        },
      },
    );
  return (
    <Modal
      open
      title="操作记录保留期"
      okText="保存"
      cancelText="取消"
      confirmLoading={save.isPending}
      onOk={() => form.submit()}
      onCancel={onClose}
      destroyOnHidden
    >
      <Form<Draft>
        form={form}
        layout="vertical"
        initialValues={{ forever: settings.retention_days === null, days: settings.retention_days ?? 365 }}
        onFinish={submit}
      >
        <Form.Item name="forever">
          <Radio.Group
            options={[
              { value: true, label: "永久保留" },
              { value: false, label: "按天数保留" },
            ]}
          />
        </Form.Item>
        <Form.Item
          name="days"
          label="保留天数"
          extra="超过天数的记录每天清理一次；平台记录始终永久保留。"
          rules={[{ required: !forever, message: `填写 ${RETENTION_MIN_DAYS}–${RETENTION_MAX_DAYS} 天` }]}
        >
          <InputNumber
            aria-label="保留天数"
            min={RETENTION_MIN_DAYS}
            max={RETENTION_MAX_DAYS}
            precision={0}
            disabled={forever}
            suffix="天"
          />
        </Form.Item>
      </Form>
    </Modal>
  );
}

export function Retention({ gameId, platform }: { readonly gameId: string; readonly platform: boolean }) {
  const settings = useAuditSettings(gameId);
  const [editing, setEditing] = useState(false);
  if (platform) return "平台记录永久保留";
  if (settings.isPending) return "保留期读取中…";
  if (settings.isError) return <Typography.Text type="danger">{errorTitle(settings.error)}</Typography.Text>;
  return (
    <>
      保留期：{words(settings.data)}
      <Button type="link" size="small" onClick={() => setEditing(true)}>
        修改
      </Button>
      {editing ? <RetentionDialog gameId={gameId} settings={settings.data} onClose={() => setEditing(false)} /> : null}
    </>
  );
}
