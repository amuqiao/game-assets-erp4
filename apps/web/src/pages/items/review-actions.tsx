// 人工选片沿用 Ant Design 确认框，单件和跨页选择共用版本提交与逐项结果。卡片以按钮兼作状态，改判与审核说明放在详情。

import { CheckOutlined } from "@ant-design/icons";
import type { components } from "@erp4/api-types";
import { Alert, App, Button, Flex, Input, Modal, Tag, Tooltip, Typography } from "antd";
import { useState } from "react";
import { type ItemRow, useReviewItems } from "../../api/queries/items.ts";
import { useReviewUsage, useWithdrawAffected } from "../../api/queries/review-usage.ts";
import { ItemThumb } from "../../components/item/item-thumb.tsx";
import { StatusTag } from "../../components/status-tag.tsx";
import { ITEM_REVIEW } from "../../dicts/index.ts";
import { canWithdraw, ReviewUsage } from "./review-usage.tsx";

type Decision = "APPROVED" | "REJECTED";
type ReviewTags = components["schemas"]["Product"]["review_tags"];
const DECISIONS = [
  { status: "APPROVED", key: "approved", title: "采用" },
  { status: "REJECTED", key: "rejected", title: "淘汰" },
] as const;

export function ReviewTag({ review }: { readonly review: ItemRow["review"] }) {
  if (!review) return null;
  const entry = ITEM_REVIEW[review.status];
  return <StatusTag tone={entry.tone}>{entry.title}</StatusTag>;
}

export function ReviewLabels({ review }: { readonly review: ItemRow["review"] }) {
  if (!review?.tags.length) return null;
  return (
    <Flex gap={4} wrap aria-label="审核标签">
      {review.tags.map((tag) => (
        <Tag key={tag}>{tag}</Tag>
      ))}
    </Flex>
  );
}

/** 卡片上的审核：待审给两个决定，审过只留灰色的当前决定，点它打开详情改判。 */
export function CardReview({
  gameId,
  item,
  reviewTags,
  onOpen,
}: {
  readonly gameId: string;
  readonly item: ItemRow;
  readonly reviewTags?: ReviewTags | undefined;
  readonly onOpen: () => void;
}) {
  const decided = DECISIONS.find((d) => d.status === item.review?.status);
  if (decided)
    return (
      <Tooltip title={`${ITEM_REVIEW[decided.status].title}，点击查看或修改`}>
        <Button size="small" color="default" variant="filled" onClick={onOpen}>
          {decided.title}
        </Button>
      </Tooltip>
    );
  if (item.review?.status === "REFERENCE") return <ReviewTag review={item.review} />;
  return <ReviewActions gameId={gameId} items={[item]} compact reviewTags={reviewTags} />;
}

export function ReviewActions({
  gameId,
  items,
  onComplete,
  compact = false,
  reviewTags,
}: {
  readonly gameId: string;
  readonly items: readonly ItemRow[];
  readonly onComplete?: (failed: string[]) => void;
  readonly compact?: boolean;
  readonly reviewTags?: ReviewTags | undefined;
}) {
  const save = useReviewItems(gameId);
  const { message, modal } = App.useApp();
  const [draft, setDraft] = useState<{ status: Decision; items: readonly ItemRow[] } | null>(null);
  const [note, setNote] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [failed, setFailed] = useState<{ id: string; title: string; error: string }[]>([]);
  const [withdraw, setWithdraw] = useState(true);
  const withdrawal = useWithdrawAffected(gameId);
  const revoked = draft?.status === "REJECTED" ? draft.items.filter((item) => item.review?.status === "APPROVED") : [];
  const usage = useReviewUsage(gameId, revoked);
  const saving = save.isPending || withdrawal.isPending;
  const one = items.length === 1 ? items[0] : undefined;
  if (one?.review?.status === "REFERENCE")
    return <Typography.Text type="secondary">仅供对照，不能用于出关</Typography.Text>;
  const reviewable = items.filter((item) => item.actions.review?.allowed);
  // 单件可以重选当前决定来修改标签和备注，批量只提交决定会改变的素材。
  const targets = (status: Decision) =>
    one ? reviewable : reviewable.filter((item) => item.review?.status !== status);
  const reason =
    reviewable.length > 0 ? "所选素材已是这个决定" : (items[0]?.actions.review?.reason ?? "所选素材当前不能审核");
  const action = DECISIONS.find((d) => d.status === draft?.status);
  const options = action && reviewTags?.[action.key];
  const single = draft?.items.length === 1 ? draft.items[0] : undefined;
  const excluded = draft ? items.length - reviewable.length : 0;
  const unchanged = draft ? reviewable.length - draft.items.length : 0;
  const submit = async () => {
    if (!draft) return;
    const affected = withdraw && revoked.length ? (usage.data ?? []).filter(canWithdraw) : [];
    const result = await save.mutateAsync({ ...draft, note, tags });
    const failures = result.filter((entry): entry is typeof entry & { error: string } => entry.error !== undefined);
    // 只撤回受已保存的改判影响的册，没改成的素材不牵连它所在的册。
    const saved = new Set(result.flatMap((entry) => (entry.error === undefined ? [entry.id] : [])));
    const albums = affected.filter((album) => album.origins.some((id) => saved.has(id)));
    const kept = albums.length ? await withdrawal.mutateAsync(albums) : [];
    setFailed(failures);
    setDraft(null);
    onComplete?.(failures.map((entry) => entry.id));
    // 全部改判成功会清空选择并卸载批量栏，册的失败要用应用级弹窗才不会一起消失。
    if (kept.length)
      modal.warning({
        title: "素材已改判，部分册未能撤回",
        content: (
          <Flex vertical gap="small">
            <Typography.Text>以下册仍是已发布，请到册编辑页查看后再撤回。</Typography.Text>
            {kept.map((album) => (
              <Alert key={album.id} type="error" title={album.title} description={album.error} />
            ))}
          </Flex>
        ),
        okText: "知道了",
      });
    if (!failures.length && !kept.length)
      void message.success(
        `${ITEM_REVIEW[draft.status].title} ${result.length} 件${albums.length ? `，撤回 ${albums.length} 本册` : ""}`,
      );
  };
  return (
    <>
      <Flex gap={compact ? 4 : "small"} wrap role="group" aria-label="人工选片操作">
        {DECISIONS.map(({ status, key, title }) => {
          const current = one?.review?.status === status ? one.review : undefined;
          const chosen = targets(status);
          const tone = current
            ? ({ color: "default", variant: "filled", icon: <CheckOutlined /> } as const)
            : status === "APPROVED"
              ? ({ color: "primary", variant: "solid" } as const)
              : ({ color: "danger", variant: "outlined" } as const);
          return (
            <Tooltip
              key={status}
              title={chosen.length ? (current ? "当前决定，点击修改标签和备注" : undefined) : reason}
            >
              <span>
                <Button
                  {...tone}
                  aria-label={title}
                  {...(one ? { "aria-pressed": current !== undefined } : {})}
                  size={compact ? "small" : "middle"}
                  disabled={!chosen.length || saving}
                  onClick={() => {
                    setDraft({ status, items: chosen });
                    setWithdraw(true);
                    setNote(current?.note ?? "");
                    setTags(current ? current.tags.filter((tag) => reviewTags?.[key].includes(tag)) : []);
                  }}
                >
                  {title}
                </Button>
              </span>
            </Tooltip>
          );
        })}
      </Flex>
      <Modal
        open={draft !== null}
        title={`确认${action?.title ?? "审核"} ${draft?.items.length ?? 0} 件素材？`}
        okText={`确认${action?.title ?? "审核"}`}
        okButtonProps={{
          danger: draft?.status === "REJECTED",
          // 没查出受影响的册就不能确认，否则会漏掉默认要撤回的册。
          disabled: revoked.length > 0 && !usage.isSuccess,
        }}
        confirmLoading={saving}
        cancelButtonProps={{ disabled: saving }}
        closable={!saving}
        mask={{ closable: !saving }}
        keyboard={!saving}
        onCancel={() => setDraft(null)}
        onOk={() => void submit()}
        destroyOnHidden
      >
        <Flex vertical gap="middle">
          <Alert
            type={revoked.length > 0 ? "warning" : "info"}
            showIcon
            title={
              revoked.length > 0
                ? `其中 ${revoked.length} 件已采用，改判后不能再选用。`
                : draft?.status === "APPROVED"
                  ? "采用后进入正式原料库，可随时改判。"
                  : "保留原件和生产记录，可随时改判。"
            }
            description={
              revoked.length > 0
                ? "册里的件和生产记录不会移除。引用它的册要先移除、换件或重新采用才能发布。"
                : undefined
            }
          />
          {excluded > 0 ? (
            <Typography.Text type="secondary">已排除 {excluded} 件当前不可审核的素材。</Typography.Text>
          ) : null}
          {unchanged > 0 ? (
            <Typography.Text type="secondary">已跳过 {unchanged} 件决定相同的素材。</Typography.Text>
          ) : null}
          {single ? (
            <Flex gap="middle" align="center">
              {single.thumbnail ? (
                <ItemThumb
                  gameId={gameId}
                  thumbnail={single.thumbnail}
                  product={undefined}
                  alt={single.title}
                  size={120}
                  preview
                />
              ) : null}
              <Typography.Text strong>{single.title}</Typography.Text>
            </Flex>
          ) : (
            <ul style={{ maxHeight: 180, overflow: "auto", margin: 0, paddingInlineStart: 24 }}>
              {draft?.items.map((item) => (
                <li key={item.id}>{item.title}</li>
              ))}
            </ul>
          )}
          {revoked.length > 0 ? (
            <ReviewUsage gameId={gameId} usage={usage} withdraw={withdraw} disabled={saving} onWithdraw={setWithdraw} />
          ) : null}
          {options?.length ? (
            <div>
              <Typography.Paragraph style={{ marginBottom: 8 }}>审核标签（选填，可多选）</Typography.Paragraph>
              <Flex gap={8} wrap role="group" aria-label="选择审核标签">
                {options.map((tag) => (
                  <Tag.CheckableTag
                    key={tag}
                    checked={tags.includes(tag)}
                    disabled={saving}
                    onChange={(checked) =>
                      setTags((current) => (checked ? [...current, tag] : current.filter((value) => value !== tag)))
                    }
                  >
                    {tag}
                  </Tag.CheckableTag>
                ))}
              </Flex>
            </div>
          ) : null}
          <div>
            <Typography.Paragraph style={{ marginBottom: 6 }}>审核备注（选填）</Typography.Paragraph>
            <Input.TextArea
              aria-label="审核备注"
              value={note}
              maxLength={2000}
              rows={3}
              onChange={(e) => setNote(e.target.value)}
              disabled={saving}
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
          {failed.map((entry) => (
            <Alert key={entry.id} type="error" title={entry.title} description={entry.error} />
          ))}
        </Flex>
      </Modal>
    </>
  );
}
