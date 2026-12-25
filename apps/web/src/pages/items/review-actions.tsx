// 人工选片沿用 Ant Design 确认框，单件和跨页选择共用版本提交与逐项结果。
import { Alert, App, Button, Dropdown, Flex, Input, Modal, Tooltip, Typography } from "antd";
import { useState } from "react";
import { type ItemRow, useReviewItems } from "../../api/queries/items.ts";
import { StatusTag } from "../../components/status-tag.tsx";
import { ITEM_REVIEW } from "../../dicts/index.ts";

type Decision = Exclude<NonNullable<ItemRow["review"]>["status"], "PENDING">;
const DECISIONS = [
  { status: "APPROVED", title: "采用" },
  { status: "REWORK", title: "待修改" },
  { status: "REJECTED", title: "淘汰" },
  { status: "REFERENCE", title: "标为竞品参考" },
] as const;

export function ReviewTag({ review }: { readonly review: ItemRow["review"] }) {
  if (!review) return null;
  const entry = ITEM_REVIEW[review.status];
  return <StatusTag tone={entry.tone}>{entry.title}</StatusTag>;
}

export function ReviewActions({
  gameId,
  items,
  onComplete,
  compact = false,
}: {
  readonly gameId: string;
  readonly items: readonly ItemRow[];
  readonly onComplete?: (failed: string[]) => void;
  readonly compact?: boolean;
}) {
  const save = useReviewItems(gameId);
  const { message } = App.useApp();
  const [draft, setDraft] = useState<{ status: Decision; items: readonly ItemRow[] } | null>(null);
  const [note, setNote] = useState("");
  const [failed, setFailed] = useState<{ id: string; title: string; error: string }[]>([]);
  const eligible = items.some((item) => item.actions.review?.allowed);
  const final = items.length === 1 ? items[0]?.review?.status : undefined;
  if (!eligible && (final === "APPROVED" || final === "REFERENCE"))
    return (
      <Typography.Text type="secondary">
        {final === "REFERENCE" ? "仅供对照，不能用于出关" : "已进入正式原料库"}
      </Typography.Text>
    );
  const reason = items[0]?.actions.review?.reason ?? "所选素材当前不能审核";
  const action = DECISIONS.find((d) => d.status === draft?.status);
  const submit = async () => {
    if (!draft) return;
    const result = await save.mutateAsync({ ...draft, note });
    const failures = result.filter((entry): entry is typeof entry & { error: string } => entry.error !== undefined);
    setFailed(failures);
    setDraft(null);
    onComplete?.(failures.map((entry) => entry.id));
    if (!failures.length) void message.success(`${ITEM_REVIEW[draft.status].title} ${result.length} 件`);
  };
  return (
    <>
      <Flex gap={compact ? 4 : "small"} wrap role="group" aria-label="人工选片操作">
        {DECISIONS.filter(({ status }) => status !== "REFERENCE").map(({ status, title }) => (
          <Tooltip key={status} title={eligible ? undefined : reason}>
            <span>
              <Button
                size={compact ? "small" : "middle"}
                type={status === "APPROVED" ? "primary" : "default"}
                danger={status === "REJECTED"}
                disabled={!eligible || save.isPending}
                onClick={() => {
                  setDraft({ status, items: [...items] });
                  setNote("");
                }}
              >
                {title}
              </Button>
            </span>
          </Tooltip>
        ))}
        <Dropdown
          trigger={["click"]}
          disabled={!eligible || save.isPending}
          menu={{
            items: [{ key: "REFERENCE", label: "标为竞品参考" }],
            onClick: () => {
              setDraft({ status: "REFERENCE", items: [...items] });
              setNote("");
            },
          }}
        >
          <Button size={compact ? "small" : "middle"} disabled={!eligible || save.isPending}>
            更多
          </Button>
        </Dropdown>
      </Flex>
      <Modal
        open={draft !== null}
        title={`确认${action?.title ?? "审核"} ${draft?.items.length ?? 0} 件素材？`}
        okText={`确认${action?.title ?? "审核"}`}
        okButtonProps={{ danger: draft?.status === "REJECTED" }}
        confirmLoading={save.isPending}
        cancelButtonProps={{ disabled: save.isPending }}
        closable={!save.isPending}
        mask={{ closable: !save.isPending }}
        keyboard={!save.isPending}
        onCancel={() => setDraft(null)}
        onOk={() => void submit()}
        destroyOnHidden
      >
        <Flex vertical gap="middle">
          <Alert
            type={draft?.status === "APPROVED" ? "warning" : "info"}
            showIcon
            title={
              draft?.status === "REFERENCE"
                ? "只作竞品参考，不能用于出关，确认后不能改判。"
                : draft?.status === "APPROVED"
                  ? "采用后成为正式原料，不能撤回。"
                  : "保留原件和生产记录，可再次审核。"
            }
          />
          <ul style={{ maxHeight: 180, overflow: "auto", margin: 0, paddingInlineStart: 24 }}>
            {draft?.items.map((item) => (
              <li key={item.id}>{item.title}</li>
            ))}
          </ul>
          <div>
            <Typography.Paragraph style={{ marginBottom: 6 }}>审核备注（选填）</Typography.Paragraph>
            <Input.TextArea
              aria-label="审核备注"
              value={note}
              maxLength={2000}
              showCount
              rows={3}
              onChange={(e) => setNote(e.target.value)}
              disabled={save.isPending}
            />
          </div>
        </Flex>
      </Modal>
      <Modal
        open={failed.length > 0}
        title="部分素材未能完成审核"
        destroyOnHidden
        footer={<Button onClick={() => setFailed([])}>知道了</Button>}
        onCancel={() => setFailed([])}
      >
        <Typography.Paragraph>
          {onComplete
            ? "成功项已更新。以下素材仍保持选中，请查看最新状态后再决定。"
            : "请查看素材的最新状态与以下原因后再决定。"}
        </Typography.Paragraph>
        <Flex vertical gap="small">
          {failed.map((item) => (
            <Alert key={item.id} type="error" title={item.title} description={item.error} />
          ))}
        </Flex>
      </Modal>
    </>
  );
}
