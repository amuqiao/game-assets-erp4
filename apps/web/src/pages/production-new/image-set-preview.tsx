import type { RJSFSchema } from "@rjsf/utils";
import { Alert, Button, Card, Flex, Image, Modal, Spin, Typography } from "antd";
import { useState } from "react";
import { errorTitle } from "../../api/client.ts";
import { useProducts } from "../../api/queries/games.ts";
import { type ItemRow, useItemsByIds } from "../../api/queries/items.ts";
import { FramePlayer } from "../../components/content/frame-player.tsx";
import { backdropStyle, FrameCell, fitScale, frameSize, useNaturalSize } from "../../components/content/frame-view.tsx";
import { LayerView } from "../../components/content/layer-view.tsx";
import { asSchema } from "../../components/params-form/schema-ui.ts";
import { type StripFrames, stripFramesOf } from "../../lib/frames.ts";
import { itemContentUrl } from "../../lib/urls.ts";

interface Role {
  key: string;
  title: string;
  id?: string;
}
export function ImageSetPreview({
  gameId,
  schema,
  params,
}: {
  gameId: string;
  schema: RJSFSchema;
  params: Record<string, unknown>;
}) {
  const roles: Role[] = [];
  for (const [key, value] of Object.entries(schema.properties ?? {})) {
    const field = asSchema(value);
    if (field?.["x-image-preview"] !== true) continue;
    const id = params[key];
    roles.push({
      key,
      title: typeof field.title === "string" ? field.title : key,
      ...(typeof id === "string" && id ? { id } : {}),
    });
  }
  return roles.length ? <ImageSet gameId={gameId} roles={roles} /> : null;
}

function ImageSet({ gameId, roles }: { gameId: string; roles: Role[] }) {
  const products = useProducts(gameId);
  const ids = roles.flatMap((role) => (role.id ? [role.id] : []));
  const items = useItemsByIds(gameId, ids);
  const error = products.error ?? items.error;
  return (
    <Card
      size="small"
      title="组合预览"
      extra={
        <Typography.Text type="secondary">
          已选 {ids.length} / {roles.length}
        </Typography.Text>
      }
      style={{ width: 340, maxWidth: "100%", position: "sticky", top: 12 }}
    >
      <Flex vertical gap="middle">
        {error ? (
          <Alert type="error" title={errorTitle(error)} />
        ) : (
          roles.map(({ key, title, id }) => {
            const row = id ? items.data?.get(id) : undefined;
            const product = products.data?.items.find((p) => p.id === row?.product_id);
            return (
              <Flex key={key} vertical gap={4}>
                <Typography.Text strong>{title}</Typography.Text>
                {!id ? (
                  <Typography.Text type="secondary">待选择</Typography.Text>
                ) : items.isPending || products.isPending ? (
                  <Spin size="small" />
                ) : !row || row.deleted_at || !row.media_type.startsWith("image/") ? (
                  <Alert type="warning" title="图片不可用，请重新选择" />
                ) : (
                  <Selected
                    key={row.id}
                    gameId={gameId}
                    title={title}
                    row={row}
                    strip={stripFramesOf(product, row.attributes)}
                  />
                )}
              </Flex>
            );
          })
        )}
        {new Set(ids).size !== ids.length ? <Alert type="warning" title="请为每个位置选择不同的图片" /> : null}
      </Flex>
    </Card>
  );
}

function Selected({
  gameId,
  title,
  row,
  strip,
}: {
  gameId: string;
  title: string;
  row: ItemRow;
  strip: StripFrames | null;
}) {
  const [open, setOpen] = useState(false);
  const src = itemContentUrl(gameId, row.id);
  const action = strip?.layers ? "查看分层" : strip && strip.frames > 1 ? "播放动作" : "查看原图";
  const alt = title + " · " + row.title;
  const size = useNaturalSize(src);
  const first = size && strip ? { width: size.width, height: size.height / (strip.layers?.length ?? 1) } : null;
  return (
    <Flex align="center" gap="small">
      <Flex
        align="center"
        justify="center"
        style={{ ...backdropStyle("checker"), width: 68, height: 60, borderRadius: 6, overflow: "hidden" }}
      >
        {first && strip ? (
          <FrameCell
            src={src}
            strip={first}
            frames={strip.frames}
            frame={0}
            label={alt}
            scale={fitScale(frameSize(first, strip.frames), 56)}
            style={{ backgroundSize: `${strip.frames * 100}% ${(strip.layers?.length ?? 1) * 100}%` }}
          />
        ) : (
          <Image src={src} width={68} height={60} style={{ objectFit: "contain" }} preview={false} alt={alt} />
        )}
      </Flex>
      <Flex vertical style={{ minWidth: 0, flex: 1 }} align="start">
        <Typography.Text ellipsis={{ tooltip: row.title }} style={{ maxWidth: "100%" }}>
          {row.title}
        </Typography.Text>
        <Flex wrap align="center" gap="small">
          {strip && strip.frames > 1 ? <Typography.Text type="secondary">{strip.frames} 帧</Typography.Text> : null}
          <Button type="link" size="small" onClick={() => setOpen(true)} aria-label={title + " · " + action}>
            {action}
          </Button>
        </Flex>
      </Flex>
      <Modal
        open={open}
        onCancel={() => setOpen(false)}
        footer={null}
        title={alt}
        width={strip?.layers ? 1100 : 680}
        styles={{ body: { overflowX: "auto" } }}
        destroyOnHidden
      >
        {open &&
          (strip?.layers ? (
            <LayerView src={src} alt={alt} frames={strip.frames} layers={strip.layers} anchors={strip.anchors} />
          ) : strip && strip.frames > 1 ? (
            <FramePlayer src={src} frames={strip.frames} labels={strip.labels} alt={alt} />
          ) : (
            <Image src={src} alt={alt} style={{ maxHeight: "65vh", objectFit: "contain" }} />
          ))}
      </Modal>
    </Flex>
  );
}
