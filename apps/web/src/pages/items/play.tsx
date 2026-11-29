// The item's 「试玩」 and 「原件 · 图」 (ADR-0029 §3–§5, ADR-0036 §2 件详情). 试玩 follows the item's `actions.play`: it
// creates a 2-hour PLAY share with the product's player and opens it in a dialog, with the LAN QR code when the LAN
// listener is on (or, from the system status, why it is not). The picture is the product's PREVIEW player drawing the
// item from a short PREVIEW share, reused per item × player while it lasts.
import { PlayCircleOutlined } from "@ant-design/icons";
import { Alert, App, Button, Modal, Skeleton, Tooltip } from "antd";
import { useState } from "react";
import { errorTitle } from "../../api/client.ts";
import type { Item } from "../../api/queries/items.ts";
import {
  type PlayShareCreated,
  playerFor,
  useCreatePlayShare,
  usePlayers,
  usePreviewShare,
} from "../../api/queries/play.ts";
import { type SystemStatus, useSystemStatus } from "../../api/queries/system.ts";
import { PlayHost, type PlayLan } from "../../components/play/play-host.tsx";
import { formatAbsolute } from "../../lib/format.ts";

/** The LAN entrance of a share: its `lan_url`, or why the LAN listener gives none. */
function lanOf(share: PlayShareCreated, status: SystemStatus | undefined): PlayLan {
  if (share.lan_url !== null)
    return { url: share.lan_url, caption: `局域网有效至 ${formatAbsolute(share.expires_at)}` };
  const gateway = status?.play_gateway;
  if (gateway === undefined) return { url: null, reason: "正在读取局域网试玩的状态" };
  if (gateway.status === "DISABLED")
    return {
      url: null,
      reason:
        "局域网试玩未开启：在 .env 里设置 ERP4_PLAY_HOST（本机局域网地址）与 ERP4_PLAY_PUBLIC_HOST（手机访问的主机:端口）后重启 api，即可扫码在手机上试玩",
    };
  if (gateway.status === "DOWN")
    return { url: null, reason: `局域网试玩监听故障（${gateway.address ?? "无地址"}），请到系统状态查看` };
  return { url: null, reason: "这次分享没有局域网地址" };
}

function PlayDialog({
  share,
  title,
  onClose,
}: {
  readonly share: PlayShareCreated;
  readonly title: string;
  readonly onClose: () => void;
}) {
  const status = useSystemStatus();
  return (
    <Modal open title={`试玩：${title}`} width={880} footer={null} onCancel={onClose} destroyOnHidden>
      <PlayHost src={share.play_url} title={`试玩器：${title}`} until="READY" lan={lanOf(share, status.data)} />
    </Modal>
  );
}

/** 「试玩」: enabled or disabled by `actions.play`, the reason on hover. */
export function PlayButton({ gameId, item }: { readonly gameId: string; readonly item: Item }) {
  const { message } = App.useApp();
  const players = usePlayers(gameId);
  const create = useCreatePlayShare(gameId);
  const [share, setShare] = useState<PlayShareCreated | null>(null);
  const player = players.data ? playerFor(players.data.items, item.product_id, "PLAY") : null;
  let reason: string | null = null;
  if (!item.actions.play.allowed) reason = item.actions.play.reason ?? "当前不能试玩";
  else if (players.isError) reason = errorTitle(players.error);
  else if (players.data !== undefined && player === null) reason = "试玩器列表里没有这个产品的试玩器";
  const start = () => {
    if (player === null) return;
    create.mutate(
      { itemId: item.id, playerId: player.id },
      { onSuccess: setShare, onError: (error) => void message.error(errorTitle(error)) },
    );
  };
  return (
    <>
      <Tooltip title={reason}>
        {/* A disabled button gets no pointer events, so the tooltip sits on a wrapper. */}
        <span>
          <Button
            icon={<PlayCircleOutlined />}
            disabled={reason !== null}
            loading={item.actions.play.allowed && (players.isPending || create.isPending)}
            onClick={start}
          >
            试玩
          </Button>
        </span>
      </Tooltip>
      {share === null ? null : <PlayDialog share={share} title={item.title} onClose={() => setShare(null)} />}
    </>
  );
}

/** 「原件 · 图」: the PREVIEW player drawing the item. */
export function PreviewPicture({
  gameId,
  item,
  playerId,
}: {
  readonly gameId: string;
  readonly item: Item;
  readonly playerId: string;
}) {
  const share = usePreviewShare(gameId, item.id, playerId);
  if (share.isPending) return <Skeleton active paragraph={{ rows: 4 }} />;
  if (share.isError) return <Alert type="error" showIcon title={errorTitle(share.error)} />;
  return <PlayHost src={share.data.play_url} title={`预览：${item.title}`} until="PREVIEW_DONE" />;
}
