// An item's detail (ADR-0036 §2 件详情, ADR-0032 §3 详情模板), one body for the drawer and the item's own page: the header
// (picture, grade, recommended, short code; product, creation time, the Job that made it), then 内容 (attributes in
// declaration order with key attributes stressed, the original, the report when there is one), 关系 (the lineage
// from the farthest upstream to this item, and 所在册位: the album slots holding it) and 操作记录 (its audit records).
// The original shows 图 (the product's preview player) beside 结构 / 原文 when the product has one. Buttons follow the
// item's `actions`; nothing is inferred from its state.
// Sources and the Job that made the item open inside the same drawer (`open`), or on their own pages from the item page.
import { DeleteOutlined, DownloadOutlined, ExpandOutlined } from "@ant-design/icons";
import type { components } from "@erp4/api-types";
import { useNavigate } from "@tanstack/react-router";
import {
  Alert,
  App,
  Button,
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
import { useProducts } from "../../api/queries/games.ts";
import {
  type Item,
  useDeleteItem,
  useGradeLadder,
  useItem,
  useItemLineage,
  useItemReport,
  useItemText,
} from "../../api/queries/items.ts";
import { playerFor, usePlayers } from "../../api/queries/play.ts";
import type { DetailKind, DetailProps, OpenRef } from "../../components/detail-drawer.tsx";
import { AttributeValueView } from "../../components/item/attribute-column.tsx";
import { GradeTag, ItemThumb, ProductIcon } from "../../components/item/item-thumb.tsx";
import { LineageSteps } from "../../components/item/lineage-steps.tsx";
import { ReportView } from "../../components/report/report-view.tsx";
import { StatusTag } from "../../components/status-tag.tsx";
import { ITEM_MARKS, OBJECT_KIND } from "../../dicts/index.ts";
import { formatAbsolute, formatBytes, mediaTypeWord, shortCode } from "../../lib/format.ts";
import { itemContentUrl } from "../../lib/urls.ts";
import { ItemAuditTrail } from "./audit-trail.tsx";
import { Placements } from "./placements.tsx";
import { PlayButton, PreviewPicture } from "./play.tsx";

type Product = components["schemas"]["Product"];

const isText = (mediaType: string) => ["文本", "JSON"].includes(mediaTypeWord(mediaType));

function Section({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section aria-label={title}>
      <Typography.Title level={5} style={{ marginTop: 0 }}>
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

function ContentPreview({ gameId, item }: { readonly gameId: string; readonly item: Item }) {
  const word = mediaTypeWord(item.content.media_type);
  const text = useItemText(gameId, item.id, isText(item.content.media_type));
  const url = itemContentUrl(gameId, item.id);
  let preview: ReactNode;
  if (word === "图片") preview = <Image src={url} alt={item.title} style={{ maxWidth: "100%", maxHeight: 360 }} />;
  else if (!isText(item.content.media_type))
    preview = <Typography.Text type="secondary">这种类型不能预览</Typography.Text>;
  else if (text.isPending) preview = <Skeleton active paragraph={{ rows: 2 }} />;
  else if (text.isError) preview = <Alert type="error" showIcon title={errorTitle(text.error)} />;
  else preview = <TextPreview text={text.data} json={word === "JSON"} />;
  const players = usePlayers(gameId);
  const previewPlayer = players.data ? playerFor(players.data.items, item.product_id, "PREVIEW") : null;
  return (
    <Flex vertical gap="small">
      {previewPlayer === null ? (
        preview
      ) : (
        <Tabs
          size="small"
          items={[
            {
              key: "picture",
              label: "图",
              children: <PreviewPicture gameId={gameId} item={item} playerId={previewPlayer.id} />,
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

function ReportSection({ gameId, item }: { readonly gameId: string; readonly item: Item }) {
  const report = useItemReport(gameId, item.id, item.report?.media_type ?? null);
  if (report.isPending) return <Skeleton active paragraph={{ rows: 3 }} />;
  if (report.isError) return <Alert type="error" showIcon title={errorTitle(report.error)} />;
  return report.data.kind === "document" ? (
    <ReportView document={report.data.document} />
  ) : (
    <TextPreview text={report.data.text} json={false} />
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
  return (
    <Flex vertical gap="large">
      <Flex gap="middle" align="flex-start">
        <ItemThumb gameId={gameId} thumbnail={item.thumbnail} product={product} alt={item.title} size={96} preview />
        <Flex vertical gap="small" style={{ flex: 1, minWidth: 0 }}>
          <Flex gap={4} align="center" wrap>
            <GradeTag grade={item.grade} ladder={ladder.data} />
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
            column={1}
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
      <Section title="属性">
        <Descriptions
          size="small"
          bordered
          column={2}
          items={(product?.attributes ?? []).map((attribute) => ({
            key: attribute.name,
            label: attribute.key ? <Typography.Text strong>{attribute.title}</Typography.Text> : attribute.title,
            children: attribute.key ? (
              <Typography.Text strong>
                <AttributeValueView attribute={attribute} value={item.attributes[attribute.name]} />
              </Typography.Text>
            ) : (
              <AttributeValueView attribute={attribute} value={item.attributes[attribute.name]} />
            ),
          }))}
        />
      </Section>
      <Section title="原件">
        <ContentPreview gameId={gameId} item={item} />
      </Section>
      {item.report === null ? null : (
        <Section title="报告">
          <ReportSection gameId={gameId} item={item} />
        </Section>
      )}
      <Section title="来源链">
        <Lineage gameId={gameId} item={item} products={products} open={open} />
      </Section>
      <Section title="所在册位">
        <Placements gameId={gameId} itemId={item.id} />
      </Section>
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
export const ITEM_DETAIL: DetailKind = { Title: ItemTitle, Extra: ItemExtra, Body: ItemDetailLoader };
