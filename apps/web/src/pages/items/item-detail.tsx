// 件详情（ADR-0034 §8，ADR-0036 §2），抽屉与整页共用一个主体，回答「这件好不好」：头部（缩略图、档位、推荐、短码；
// 产品、创建时间、产出它的 Job）→ 关键属性条 → 原件（有预览试玩器时「图 / 结构」，限高屏高 70%；声明了 `media.fields`
// 的 JSON 按字段显示，声明了 `media.frames` 的横条显示「帧 / 播放 / 原图」（分层的显示「分层 / 原图」），图片来源排成图墙；音频原件是 `AudioPlayer`，ADR-0042 §12）→ 报告（结论 + 各步
// 原地展开，右上「整页」）→ 来源链 → 所在册位 → 全部属性（收起） → 操作记录。
// 按钮看件的 `actions`，不按状态推断。
// Sources and the Job that made the item open inside the same drawer (`open`), or on their own pages from the item page.
import { DeleteOutlined, DownloadOutlined, ExpandOutlined } from "@ant-design/icons";
import type { components } from "@erp4/api-types";
import { sourcePng } from "@erp4/sdk/png/trace";
import { useNavigate } from "@tanstack/react-router";
import {
  Alert,
  App,
  Button,
  Collapse,
  Descriptions,
  Flex,
  Image,
  Popconfirm,
  Result,
  Skeleton,
  Tabs,
  Tooltip,
  Typography,
  theme,
} from "antd";
import type { ReactNode } from "react";
import { ApiError, errorTitle } from "../../api/client.ts";
import { useJobTypes, useProducts } from "../../api/queries/games.ts";
import {
  type Item,
  itemPng,
  useDeleteItem,
  useGradeLadder,
  useItem,
  useItemLineage,
  useItemText,
} from "../../api/queries/items.ts";
import { playerFor, usePlayers } from "../../api/queries/play.ts";
import { AudioPlayer } from "../../components/content/audio-player.tsx";
import { FramePlayer } from "../../components/content/frame-player.tsx";
import { FrameView } from "../../components/content/frame-view.tsx";
import { LayerView } from "../../components/content/layer-view.tsx";
import { NineSlicePreview } from "../../components/content/nine-slice-preview.tsx";
import type { DetailKind, DetailProps, OpenRef } from "../../components/detail-drawer.tsx";
import { AttributeValueView } from "../../components/item/attribute-column.tsx";
import { GradeTag, hasGradeLadder, ItemThumb, isModelProduct, ProductIcon } from "../../components/item/item-thumb.tsx";
import { LineageSteps } from "../../components/item/lineage-steps.tsx";
import { StatusTag } from "../../components/status-tag.tsx";
import { ITEM_MARKS, OBJECT_KIND } from "../../dicts/index.ts";
import { defaultLoop, descriptionOf, isAudio, waveformOf } from "../../lib/audio.ts";
import { downloadBlob } from "../../lib/csv.ts";
import { formatAbsolute, formatBytes, mediaTypeWord, shortCode } from "../../lib/format.ts";
import { stripFramesOf } from "../../lib/frames.ts";
import { itemAction } from "../../lib/item-action.ts";
import { nineSliceOf } from "../../lib/nine-slice.ts";
import { itemContentUrl } from "../../lib/urls.ts";
import { AudioOriginal } from "./audio-original.tsx";
import { ItemAuditTrail } from "./audit-trail.tsx";
import { ImageFocusAction } from "./image-focus-editor.tsx";
import { ITEM_DRAWER_WIDTH, ItemReport, KeyAttributes } from "./item-report.tsx";
import { ModelRenders } from "./model-renders.tsx";
import { Placements } from "./placements.tsx";
import { PlayButton, PreviewPicture } from "./play.tsx";

import { ReviewActions, ReviewLabels, ReviewTag } from "./review-actions.tsx";

type Product = components["schemas"]["Product"];
type ContentField = NonNullable<Product["media"]["fields"]>[number];

/** 原件预览的高度上限：屏高的 70%（ADR-0034 §8），宽度撑满抽屉；试玩器画面只缩不放（放大会糊）。 */
const previewMaxHeight = () => Math.round(window.innerHeight * 0.7);

const isText = (mediaType: string) => ["文本", "JSON"].includes(mediaTypeWord(mediaType));

function Section({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  const { token } = theme.useToken();
  return (
    <section aria-label={title}>
      <Typography.Title
        level={5}
        style={{
          marginTop: 0,
          paddingBottom: token.paddingXS,
          borderBottom: `1px solid ${token.colorBorderSecondary}`,
        }}
      >
        {title}
      </Typography.Title>
      {children}
    </section>
  );
}

function TextPreview({ text, json }: { readonly text: string; readonly json: boolean }) {
  const { token } = theme.useToken();
  let shown = text;
  let invalid = false;
  if (json)
    try {
      shown = JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      invalid = true;
    }
  return (
    <Flex vertical gap={4}>
      {invalid ? <Alert type="warning" showIcon title="内容不是合法的 JSON，按原文显示" /> : null}
      <pre
        style={{
          margin: 0,
          maxHeight: 320,
          overflow: "auto",
          padding: token.paddingSM,
          background: token.colorFillQuaternary,
          borderRadius: token.borderRadius,
          fontFamily: token.fontFamilyCode,
          fontSize: token.fontSizeSM,
          whiteSpace: "pre-wrap",
          wordBreak: "break-all",
        }}
      >
        {shown}
      </pre>
    </Flex>
  );
}

/** A JSON content the product declares `media.fields` for, field by field (ADR-0042 §12); otherwise why not. */
function FieldsPreview({ text, fields }: { readonly text: string; readonly fields: readonly ContentField[] }) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = undefined;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
    return (
      <Flex vertical gap={4}>
        <Alert type="warning" showIcon title="内容不是 JSON 对象，按原文显示" />
        <TextPreview text={text} json={false} />
      </Flex>
    );
  const record = parsed as Record<string, unknown>;
  return (
    <Descriptions
      size="small"
      bordered
      column={1}
      items={fields.map((field) => {
        const value = record[field.key];
        return {
          key: field.key,
          label: field.title,
          children:
            value === undefined || value === "" ? (
              <Typography.Text type="secondary">（空）</Typography.Text>
            ) : (
              <Typography.Paragraph style={{ margin: 0, whiteSpace: "pre-wrap" }}>
                {typeof value === "string" ? value : JSON.stringify(value)}
              </Typography.Paragraph>
            ),
        };
      })}
    />
  );
}

const isImageProduct = (product: Product | undefined) =>
  product?.media.content.every((type) => type.startsWith("image/")) === true;

/**
 * The item's image sources as a wall, by role in declaration order (a style's reference images, ADR-0042 §12): click one
 * to preview them all full screen. Items without image sources show nothing.
 */
function SourceImageWall({
  gameId,
  item,
  products,
}: {
  readonly gameId: string;
  readonly item: Item;
  readonly products: readonly Product[];
}) {
  const product = products.find((p) => p.id === item.product_id);
  const roles = (product?.sources ?? []).filter((role) =>
    isImageProduct(products.find((p) => p.id === role.product_id)),
  );
  const walls = roles
    .map((role) => ({
      role,
      sources: item.sources
        .filter((s) => s.role === role.role)
        .flatMap((s) => (s.item === null || s.item.purged ? [] : [{ position: s.position ?? 0, item: s.item }]))
        .sort((a, b) => a.position - b.position),
    }))
    .filter((wall) => wall.sources.length > 0);
  if (walls.length === 0) return null;
  return (
    <Flex vertical gap="small">
      {walls.map(({ role, sources }) => (
        <Flex key={role.role} vertical gap={4} role="group" aria-label={role.title}>
          <Typography.Text type="secondary">
            {role.title}（{sources.length}）
          </Typography.Text>
          <Flex gap="small" wrap>
            <Image.PreviewGroup>
              {sources.map((source) => (
                <Image
                  key={source.item.id}
                  src={itemContentUrl(gameId, source.item.id)}
                  alt={source.item.title}
                  width={96}
                  height={96}
                  style={{ objectFit: "contain", imageRendering: "pixelated" }}
                />
              ))}
            </Image.PreviewGroup>
          </Flex>
        </Flex>
      ))}
    </Flex>
  );
}

function ContentPreview({
  gameId,
  item,
  product,
}: {
  readonly gameId: string;
  readonly item: Item;
  readonly product: Product | undefined;
}) {
  const word = mediaTypeWord(item.content.media_type);
  const fields = product?.media.fields ?? null;
  const text = useItemText(gameId, item.id, isText(item.content.media_type));
  const url = itemContentUrl(gameId, item.id);
  let preview: ReactNode;
  if (word === "图片")
    // 撑满宽度、按像素放大（像素画不糊）；点图全屏预览，可再缩放。
    preview = (
      <Image
        src={url}
        alt={item.title}
        width="100%"
        style={{ maxHeight: "70vh", objectFit: "contain", imageRendering: "pixelated" }}
      />
    );
  else if (isAudio(item.content.media_type))
    // 音频原件：大波形（产品声明了 `media.waveform` 且量出了）或只有时间条，经全页共用的试听上下文播放。
    preview = (
      <AudioPlayer
        src={url}
        label={item.title}
        peaks={waveformOf(product, item.attributes)}
        defaultLoop={defaultLoop(product, item.attributes)}
      />
    );
  else if (!isText(item.content.media_type))
    preview = <Typography.Text type="secondary">这种类型不能预览</Typography.Text>;
  else if (text.isPending) preview = <Skeleton active paragraph={{ rows: 2 }} />;
  else if (text.isError) preview = <Alert type="error" showIcon title={errorTitle(text.error)} />;
  else if (fields !== null) preview = <FieldsPreview text={text.data} fields={fields} />;
  else preview = <TextPreview text={text.data} json={word === "JSON"} />;
  const players = usePlayers(gameId);
  const previewPlayer = players.data ? playerFor(players.data.items, item.product_id, "PREVIEW") : null;
  // 音频原件：页签「波形 | 声谱」，声谱取报告里的热力图块（ADR-0042 §12）。
  if (isAudio(item.content.media_type))
    return (
      <Flex vertical gap="small">
        <AudioOriginal gameId={gameId} item={item} waveform={preview} />
        <Flex align="center" gap="small">
          <Button size="small" icon={<DownloadOutlined />} href={url} download>
            下载原件
          </Button>
          <Typography.Text type="secondary">
            {word} · {formatBytes(item.content.size_bytes)}
          </Typography.Text>
        </Flex>
      </Flex>
    );
  // 横条原件（产品声明了 `media.frames`）：帧视图、播放（多帧时）与原图（ADR-0042 §12）。
  const strip = word === "图片" ? stripFramesOf(product, item.attributes) : null;
  // 界面图（产品声明了 `media.nine_slice`）：九宫格预览与原图（ADR-0042 §12）。
  const nine = word === "图片" ? nineSliceOf(product, item.attributes) : ({ kind: "none" } as const);
  return (
    <Flex vertical gap="small">
      {strip !== null ? (
        <Tabs
          size="small"
          items={[
            ...(strip.layers !== null
              ? [
                  {
                    key: "layers",
                    label: "分层",
                    children: (
                      <LayerView
                        src={url}
                        frames={strip.frames}
                        layers={strip.layers}
                        anchors={strip.anchors}
                        alt={item.title}
                      />
                    ),
                  },
                ]
              : [
                  {
                    key: "frames",
                    label: "帧",
                    children: <FrameView src={url} frames={strip.frames} labels={strip.labels} alt={item.title} />,
                  },
                ]),
            ...(strip.layers === null && strip.frames > 1
              ? [
                  {
                    key: "play",
                    label: "播放",
                    children: <FramePlayer src={url} frames={strip.frames} labels={strip.labels} alt={item.title} />,
                  },
                ]
              : []),
            { key: "raw", label: "原图", children: preview },
          ]}
        />
      ) : nine.kind !== "none" ? (
        <Tabs
          size="small"
          items={[
            {
              key: "nine",
              label: "九宫格",
              children:
                nine.kind === "invalid" ? (
                  <Alert type="warning" showIcon title={`边距属性「${nine.attribute}」缺失或不是非负整数`} />
                ) : (
                  <NineSlicePreview src={url} margins={nine.margins} alt={item.title} />
                ),
            },
            { key: "raw", label: "原图", children: preview },
          ]}
        />
      ) : previewPlayer === null ? (
        preview
      ) : (
        <Tabs
          size="small"
          items={[
            {
              key: "picture",
              label: "图",
              children: (
                <PreviewPicture
                  gameId={gameId}
                  item={item}
                  playerId={previewPlayer.id}
                  maxHeight={previewMaxHeight()}
                />
              ),
            },
            { key: "raw", label: word === "JSON" ? "结构" : word === "图片" ? "原图" : "原文", children: preview },
          ]}
        />
      )}
      <Flex align="center" gap="small">
        <Button size="small" icon={<DownloadOutlined />} href={url} download>
          下载原件
        </Button>
        <Typography.Text type="secondary">
          {word} · {formatBytes(item.content.size_bytes)}
        </Typography.Text>
      </Flex>
    </Flex>
  );
}

function Lineage({
  gameId,
  item,
  products,
  open,
}: {
  readonly gameId: string;
  readonly item: Item;
  readonly products: readonly Product[];
  readonly open: OpenRef;
}) {
  const lineage = useItemLineage(gameId, item.id);
  if (lineage.isPending) return <Skeleton active paragraph={{ rows: 2 }} />;
  if (lineage.isError) return <Alert type="error" showIcon title={errorTitle(lineage.error)} />;
  if (lineage.data.edges.length === 0)
    return <Typography.Text type="secondary">没有来源：这件不是由其他件做成的</Typography.Text>;
  const productOf = (id: string) => products.find((p) => p.id === id);
  return (
    <LineageSteps
      lineage={lineage.data}
      itemId={item.id}
      productTitle={(id) => productOf(id)?.title ?? id}
      roleTitle={(productId, role) => productOf(productId)?.sources.find((s) => s.role === role)?.title ?? role}
      onOpen={(node) => open(`item:${node.id}`, item.title)}
    />
  );
}

/**
 * 删除 (I8), enabled by `actions.delete` (the reason on hover): confirmed, the item moves into the recycle bin. A refusal
 * because something still holds it (an album, an item made from it, an unfinished Job) lists the holders.
 */
function DeleteItem({ gameId, item }: { readonly gameId: string; readonly item: Item }) {
  const { message, modal } = App.useApp();
  const remove = useDeleteItem(gameId);
  const state = item.actions.delete;
  const button = (
    <Button icon={<DeleteOutlined />} danger disabled={!state.allowed} loading={remove.isPending}>
      删除
    </Button>
  );
  if (!state.allowed)
    return (
      <Tooltip title={state.reason ?? "当前不能删除"}>
        {/* A disabled button gets no pointer events, so the tooltip sits on a wrapper. */}
        <span>{button}</span>
      </Tooltip>
    );
  const refused = (error: unknown) => {
    if (!(error instanceof ApiError) || error.holders.length === 0) return void message.error(errorTitle(error));
    modal.error({
      title: error.title,
      content: (
        <ul aria-label="持有者" style={{ margin: 0, paddingInlineStart: 20 }}>
          {error.holders.map((holder) => (
            <li key={`${holder.kind}:${holder.id}`}>
              {OBJECT_KIND[holder.kind].title}「{holder.name}」
            </li>
          ))}
        </ul>
      ),
    });
  };
  return (
    <Popconfirm
      title={`删除「${item.title}」？`}
      description="移入回收站，可在「回收站」恢复。"
      okText="删除"
      okButtonProps={{ danger: true }}
      cancelText="不删除"
      onConfirm={() =>
        remove.mutate(item.id, { onSuccess: () => void message.success("已移入回收站"), onError: refused })
      }
    >
      {button}
    </Popconfirm>
  );
}

/** The item's actions for the drawer's and the page's header (ADR-0010 §3). */
export function ItemActions({ gameId, item }: { readonly gameId: string; readonly item: Item }) {
  return (
    <Flex gap="small">
      <PlayButton gameId={gameId} item={item} />
      {item.media_type.startsWith("image/") && item.deleted_at === null ? (
        <ImageFocusAction key={`${gameId}:${item.id}`} gameId={gameId} item={item} />
      ) : null}
      <DeleteItem gameId={gameId} item={item} />
    </Flex>
  );
}

export interface ItemDetailProps {
  readonly gameId: string;
  readonly item: Item;
  readonly products: readonly Product[];
  readonly open: OpenRef;
}

export function ItemDetail({ gameId, item, products, open }: ItemDetailProps) {
  const product = products.find((p) => p.id === item.product_id);
  const ladder = useGradeLadder(gameId, item.product_id);
  const description = descriptionOf(product, item.attributes);
  const jobTypes = useJobTypes(gameId);
  const { message } = App.useApp();
  const hasPngHandoff =
    item.deleted_at === null &&
    item.content.media_type === "image/png" &&
    jobTypes.data?.items.some(
      (job) => job.visibility === "PUBLIC" && job.params_schema["x-png-source-product"] === item.product_id,
    );
  const actionJobs =
    item.deleted_at === null
      ? (jobTypes.data?.items ?? []).filter((job) => itemAction(job)?.product === item.product_id)
      : [];
  const navigate = useNavigate();
  return (
    <Flex vertical gap="large">
      {description === null ? null : (
        <Typography.Paragraph type="secondary" style={{ margin: 0 }} aria-label="描述">
          {description}
        </Typography.Paragraph>
      )}
      <Flex gap="middle" align="flex-start">
        <ItemThumb gameId={gameId} thumbnail={item.thumbnail} product={product} alt={item.title} size={96} preview />
        <Flex vertical gap="small" style={{ flex: 1, minWidth: 0 }}>
          <Flex gap={4} align="center" wrap>
            <ReviewTag review={item.review} />
            {hasGradeLadder(ladder.data) ? <GradeTag grade={item.grade} ladder={ladder.data} /> : null}
            {item.recommended ? (
              <StatusTag tone={ITEM_MARKS.recommended.tone}>{ITEM_MARKS.recommended.title}</StatusTag>
            ) : null}
            {item.deleted_at === null ? null : (
              <StatusTag tone={ITEM_MARKS.deleted.tone}>{ITEM_MARKS.deleted.title}</StatusTag>
            )}
            <Typography.Text code copyable={{ text: item.id, tooltips: ["复制完整 id", "已复制"] }}>
              {shortCode(item.id)}
            </Typography.Text>
          </Flex>
          <Descriptions
            size="small"
            column={{ xs: 1, sm: 2 }}
            items={[
              {
                key: "product",
                label: "产品",
                children: (
                  <Flex gap={4} align="center">
                    <ProductIcon product={product} />
                    {product?.title ?? item.product_id}
                  </Flex>
                ),
              },
              { key: "created", label: "创建时间", children: formatAbsolute(item.created_at) },
              {
                key: "job",
                label: "产出它的 Job",
                children:
                  item.producer_job_id === null ? (
                    "—"
                  ) : (
                    <Typography.Link code onClick={() => open(`job:${item.producer_job_id}`, item.title)}>
                      {shortCode(item.producer_job_id)}
                    </Typography.Link>
                  ),
              },
            ]}
          />
        </Flex>
      </Flex>
      <KeyAttributes item={item} product={product} />
      {item.review ? (
        <Section title="人工审核">
          <Flex vertical gap="small">
            <ReviewActions key={item.id} gameId={gameId} items={[item]} reviewTags={product?.review_tags} />
            {item.review.status === "APPROVED" ? (
              <Typography.Text type="secondary">已进入正式原料库</Typography.Text>
            ) : null}
            <ReviewLabels review={item.review} />
            {item.review.note ? (
              <Typography.Text type="secondary">审核备注 · {item.review.note}</Typography.Text>
            ) : null}
          </Flex>
        </Section>
      ) : null}
      {actionJobs.length === 0 ? null : (
        <Flex gap="small" wrap role="group" aria-label="素材操作">
          {actionJobs.map((job) => (
            <Button
              key={job.type}
              onClick={() =>
                void navigate({
                  to: "/games/$gameId/production/new",
                  params: { gameId },
                  search: { type: job.type, from_item: item.id },
                })
              }
            >
              {job.title}
            </Button>
          ))}
        </Flex>
      )}
      {isModelProduct(product) ? (
        <ModelRenders
          key={item.id}
          gameId={gameId}
          modelId={item.id}
          producerJobId={item.producer_job_id}
          title={item.title}
          deleted={item.deleted_at !== null}
        />
      ) : (
        <Section title="原件">
          <Flex vertical gap="middle">
            {hasPngHandoff ? (
              <Flex gap="small" align="center" wrap>
                <Button
                  icon={<DownloadOutlined />}
                  onClick={async () => {
                    try {
                      const png = await sourcePng(await itemPng(gameId, item.id), item.id, item.content.sha256);
                      downloadBlob(new Blob([png], { type: "image/png" }), item.title + "-source.png");
                    } catch (error) {
                      void message.error(
                        error instanceof ApiError
                          ? error.title
                          : error instanceof Error
                            ? error.message
                            : "交接文件生成失败",
                      );
                    }
                  }}
                >
                  下载带来源 PNG
                </Button>
                <Typography.Text type="secondary">用于外部加工。采用原件后可回传成品，单独审核。</Typography.Text>
              </Flex>
            ) : null}
            <ContentPreview gameId={gameId} item={item} product={product} />
            <SourceImageWall gameId={gameId} item={item} products={products} />
          </Flex>
        </Section>
      )}
      {item.report === null ? null : (
        <Section title="报告">
          <ItemReport gameId={gameId} item={item} />
        </Section>
      )}
      <Section title="来源链">
        <Lineage gameId={gameId} item={item} products={products} open={open} />
      </Section>
      <Section title="所在册位">
        <Placements gameId={gameId} itemId={item.id} />
      </Section>
      <Collapse
        size="small"
        items={[
          {
            key: "attributes",
            label: `全部属性（${product?.attributes.length ?? 0}）`,
            children: (
              <Descriptions
                size="small"
                bordered
                column={2}
                items={(product?.attributes ?? []).map((attribute) => ({
                  key: attribute.name,
                  label: attribute.title,
                  children: <AttributeValueView attribute={attribute} value={item.attributes[attribute.name]} />,
                }))}
              />
            ),
          },
        ]}
      />
      <Section title="操作记录">
        <ItemAuditTrail gameId={gameId} itemId={item.id} />
      </Section>
    </Flex>
  );
}

/** Loads the item and shows its detail, or why it cannot. */
function ItemDetailLoader({ gameId, id, open }: DetailProps) {
  const item = useItem(gameId, id);
  const products = useProducts(gameId);
  if (item.isPending || products.isPending) return <Skeleton active paragraph={{ rows: 8 }} />;
  if (products.isError) return <Alert type="error" showIcon title={errorTitle(products.error)} />;
  if (item.isError)
    return item.error instanceof ApiError && item.error.status === 404 ? (
      <Result status="404" title="没有这件" subTitle={item.error.title} />
    ) : (
      <Alert type="error" showIcon title={errorTitle(item.error)} />
    );
  return <ItemDetail gameId={gameId} item={item.data} products={products.data.items} open={open} />;
}

function ItemTitle({ gameId, id }: DetailProps) {
  const navigate = useNavigate();
  const item = useItem(gameId, id);
  return (
    <Flex gap={4} align="center">
      <span>{item.data?.title ?? "件"}</span>
      <Tooltip title="打开整页">
        <Button
          type="text"
          size="small"
          aria-label="打开整页"
          icon={<ExpandOutlined />}
          onClick={() => void navigate({ to: "/games/$gameId/items/$itemId", params: { gameId, itemId: id } })}
        />
      </Tooltip>
    </Flex>
  );
}

function ItemExtra({ gameId, id }: DetailProps) {
  const item = useItem(gameId, id);
  return item.data ? <ItemActions gameId={gameId} item={item.data} /> : null;
}

/** The item as a kind of the detail drawer (registered by the app shell). */
export const ITEM_DETAIL: DetailKind = {
  Title: ItemTitle,
  Extra: ItemExtra,
  Body: ItemDetailLoader,
  width: ITEM_DRAWER_WIDTH,
};
