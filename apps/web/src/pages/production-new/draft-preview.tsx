import type { RJSFSchema } from "@rjsf/utils";
import { Alert, Card, Flex, Spin, Tag, Typography } from "antd";
import { type ReactNode, useEffect, useState } from "react";
import { errorTitle } from "../../api/client.ts";
import { usePlayers } from "../../api/queries/play.ts";
import {
  type DraftPreviewDeclaration,
  draftPayload,
  draftPreviewOf,
  draftUrl,
  matchesDelivery,
} from "../../components/params-form/draft-preview.ts";
import { PlayHost } from "../../components/play/play-host.tsx";
import { ImageSetPreview } from "./image-set-preview.tsx";

export const DRAFT_PREVIEW_DELAY_MS = 250;

export function ProductionPreview(props: {
  gameId: string;
  productId: string;
  schema: RJSFSchema;
  params: Record<string, unknown>;
}) {
  let declaration: DraftPreviewDeclaration | null;
  try {
    declaration = draftPreviewOf(props.schema);
  } catch (error) {
    return <Alert type="error" title={error instanceof Error ? error.message : String(error)} />;
  }
  return declaration ? <DraftPreview {...props} declaration={declaration} /> : <ImageSetPreview {...props} />;
}

function DraftPreview({
  gameId,
  productId,
  schema,
  params,
  declaration,
}: {
  gameId: string;
  productId: string;
  schema: RJSFSchema;
  params: Record<string, unknown>;
  declaration: DraftPreviewDeclaration;
}) {
  const players = usePlayers(gameId);
  const payload = draftPayload(schema, declaration.fields, params);
  const [settled, setSettled] = useState<string | null>(payload);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(payload), DRAFT_PREVIEW_DELAY_MS);
    return () => clearTimeout(timer);
  }, [payload]);
  const player = players.data?.items.find(
    (p) => p.id === declaration.player && p.product_ids.includes(productId) && p.uses.includes("PLAY"),
  );
  let delivery: ReactNode;
  if (payload && declaration.delivery) {
    const matches = matchesDelivery(declaration.delivery, payload);
    delivery = <Tag color={matches ? "green" : "gold"}>{matches ? "符合当前交付合同" : "仅储备"}</Tag>;
  }
  let content: ReactNode;
  if (players.isPending) content = <Spin aria-label="正在读取预览器" />;
  else if (players.isError) content = <Alert type="error" title={errorTitle(players.error)} />;
  else if (!player) content = <Alert type="error" title="没有匹配当前产品的生产预览器" />;
  else if (payload === null) content = <Typography.Text type="secondary">填写有效的预览参数后查看效果</Typography.Text>;
  else if (payload !== settled || settled === null) content = <Spin aria-label="正在更新预览" />;
  else {
    try {
      const src = draftUrl(gameId, player.entry, settled);
      content = <PlayHost key={src} src={src} title="生产前实时预览" until="READY" maxHeight={280} />;
    } catch (error) {
      content = <Alert type="error" title={error instanceof Error ? error.message : String(error)} />;
    }
  }
  return (
    <Card
      size="small"
      title="实时预览"
      extra={delivery}
      style={{ width: 340, maxWidth: "100%", position: "sticky", top: 12 }}
    >
      <Flex vertical gap="small">
        {content}
        <Typography.Text type="secondary">调整参数查看效果，提交后生成素材。</Typography.Text>
      </Flex>
    </Card>
  );
}
