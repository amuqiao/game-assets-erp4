// 人工选片沿用 Ant Design 确认框，单件和跨页选择共用版本提交与逐项结果。卡片以按钮兼作状态，改判与审核说明放在详情。

import { CheckOutlined } from "@ant-design/icons";
import type { components } from "@erp4/api-types";
import { Alert, App, Button, Flex, Input, Modal, Skeleton, Tag, Tooltip, Typography } from "antd";
import { useState } from "react";
import { errorTitle } from "../../api/client.ts";
import { type ItemRow, useItemSearch, useReviewItems } from "../../api/queries/items.ts";
import { ItemThumb } from "../../components/item/item-thumb.tsx";
import { StatusTag } from "../../components/status-tag.tsx";
import { ITEM_REVIEW } from "../../dicts/index.ts";
import { Placements } from "./placements.tsx";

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

/** 改判前看它用在哪里：画作通常先做成关卡再入册，所以连同直接由它做成、仍被引用的件一起列出。 */
function ReviewUsage({ gameId, item }: { readonly gameId: string; readonly item: ItemRow }) {
  const derived = useItemSearch(gameId, { source_item_id: item.id, review_status: "ALL", page: 1, page_size: 200 });
  if (derived.isPending) return <Skeleton active paragraph={{ rows: 2 }} />;
  if (derived.isError) return <Alert type="error" showIcon title={errorTitle(derived.error)} />;
  // 不能删除表示仍被册、任务或其他件引用，其余的不可能在册里。
  const held = derived.data.items.filter((row) => !row.actions.delete.allowed);
  return (
    <Flex vertical gap="small" role="region" aria-label="使用情况" style={{ maxHeight: 240, overflow: "auto" }}>
      <Typography.Text>所在册位</Typography.Text>
      <Placements gameId={gameId} itemId={item.id} />
      {derived.data.total > 0 ? <Typography.Text>由它做成的件（{derived.data.total}）</Typography.Text> : null}
      {held.map((row) => (
        <div key={row.id}>
          <Typography.Text strong>{row.title}</Typography.Text>
          <Placements gameId={gameId} itemId={row.id} />
        </div>
      ))}
      {derived.data.total > derived.data.items.length ? (
        <Typography.Text type="secondary">只核对了最近 {derived.data.items.length} 件</Typography.Text>
      ) : null}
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
  const { message } = App.useApp();
  const [draft, setDraft] = useState<{ status: Decision; items: readonly ItemRow[] } | null>(null);
  const [note, setNote] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [failed, setFailed] = useState<{ id: string; title: string; error: string }[]>([]);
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
  const revoked =
    draft?.status === "REJECTED" ? draft.items.filter((item) => item.review?.status === "APPROVED").length : 0;
  const submit = async () => {
    if (!draft) return;
    const result = await save.mutateAsync({ ...draft, note, tags });
    const failures = result.filter((entry): entry is typeof entry & { error: string } => entry.error !== undefined);
    setFailed(failures);
    setDraft(null);
    onComplete?.(failures.map((entry) => entry.id));
    if (!failures.length) void message.success(`${ITEM_REVIEW[draft.status].title} ${result.length} 件`);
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
                  disabled={!chosen.length || save.isPending}
                  onClick={() => {
                    setDraft({ status, items: chosen });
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
            type={revoked > 0 ? "warning" : "info"}
            showIcon
            title={
              revoked > 0
                ? `其中 ${revoked} 件已采用，改判后不能再选用。`
                : draft?.status === "APPROVED"
                  ? "采用后进入正式原料库，可随时改判。"
                  : "保留原件和生产记录，可随时改判。"
            }
            description={
              revoked > 0 ? "已有的册和生产记录不会移除，已发布的内容不变。引用它的草稿册要先换件才能发布。" : undefined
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
          {single && revoked > 0 ? <ReviewUsage gameId={gameId} item={single} /> : null}
          {options?.length ? (
            <div>
              <Typography.Paragraph style={{ marginBottom: 8 }}>审核标签（选填，可多选）</Typography.Paragraph>
              <Flex gap={8} wrap role="group" aria-label="选择审核标签">
                {options.map((tag) => (
                  <Tag.CheckableTag
                    key={tag}
                    checked={tags.includes(tag)}
                    disabled={save.isPending}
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
