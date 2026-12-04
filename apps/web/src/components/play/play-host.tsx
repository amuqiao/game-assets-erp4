// The play host (ADR-0029 §2, ADR-0032 §2 `PlayHost`): a game's player in a sandboxed iframe (`allow-scripts`, never
// `allow-same-origin`, so its origin is "null") and the `erp4.play/1` messages it sends. The origin cannot be checked, so
// a message counts only when it comes from this iframe's window and is a well-formed protocol message; anything else is
// ignored. `SIZE` sizes the frame, `ERROR` shows the player's problem, `READY` / `PREVIEW_DONE` end the loading state
// and reach the caller. Beside the frame: the LAN QR code for phones, or why there is none. `PlayButton` is an item's
// 「试玩」 around it, shared by 件详情 and 册编辑's selected cell: enabled by the item's `actions.play` and a PLAY
// player of its product; a click creates a 2-hour PLAY share (the page's `usePlaySession`) and opens it in a dialog.
import { PlayCircleOutlined } from "@ant-design/icons";
import type { components } from "@erp4/api-types";
import { isPlayMessage, type PlayMessage } from "@erp4/sdk/play";
import { Alert, App, Button, Flex, Modal, QRCode, Spin, Tooltip, Typography } from "antd";
import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PlaySession, PlayShareCreated } from "../../api/queries/play.ts";
import type { SystemStatus } from "../../api/queries/system.ts";
import { formatAbsolute } from "../../lib/format.ts";

/** The frame's height until the player reports its size. */
export const DEFAULT_PLAY_HEIGHT = 360;
export const QR_SIZE = 160;

/** The LAN entrance beside the frame: a QR code of `lan_url`, or why there is none. */
export type PlayLan =
  | { readonly url: string; readonly caption: ReactNode }
  | { readonly url: null; readonly reason: ReactNode };

export interface PlayHostProps {
  /** The player's absolute address (`play_url`, token in the fragment). */
  readonly src: string;
  /** The iframe's accessible name. */
  readonly title: string;
  /** The message that ends the loading state: `READY` to play, `PREVIEW_DONE` for a preview. */
  readonly until: "READY" | "PREVIEW_DONE";
  readonly lan?: PlayLan;
  readonly onReady?: () => void;
  readonly onPreviewDone?: () => void;
  /** 画面高度上限（件详情预览 360，ADR-0034 §8）；不给时只受视口限制。 */
  readonly maxHeight?: number;
}

interface FrameState {
  readonly size: { readonly width: number; readonly height: number } | null;
  readonly error: { readonly code: string; readonly message: string } | null;
  readonly done: boolean;
}

const INITIAL: FrameState = { size: null, error: null, done: false };

function next(state: FrameState, message: PlayMessage, until: PlayHostProps["until"]): FrameState {
  switch (message.type) {
    case "SIZE":
      return { ...state, size: { width: message.width, height: message.height } };
    case "ERROR":
      return { ...state, error: { code: message.code, message: message.message }, done: true };
    case "READY":
    case "PREVIEW_DONE":
      return message.type === until ? { ...state, done: true } : state;
    case "EVENT":
      return state;
  }
}

function LanCode({ lan }: { readonly lan: PlayLan }) {
  if (lan.url === null)
    return (
      <Typography.Text type="secondary" style={{ maxWidth: QR_SIZE + 40 }}>
        {lan.reason}
      </Typography.Text>
    );
  return (
    <Flex vertical align="center" gap={4} style={{ width: QR_SIZE + 40 }}>
      {/* Black on white whatever the theme: an inverted code is unreadable to many scanners (ADR-0032). */}
      <QRCode value={lan.url} type="svg" size={QR_SIZE} color="#000" bgColor="#fff" aria-label="局域网试玩二维码" />
      <Typography.Text type="secondary">手机扫码试玩</Typography.Text>
      <Typography.Text type="secondary">{lan.caption}</Typography.Text>
    </Flex>
  );
}

/** A new `src` is a new player: the frame and its state start over. */
export function PlayHost(props: PlayHostProps) {
  return <PlayFrame key={props.src} {...props} />;
}

/** The viewport height the frame leaves to what surrounds it (the dialog's offset, title and padding). */
export const RESERVED_HEIGHT = 240;

/** How much a `size` frame shrinks to fit `width` (0 while unmeasured) and the viewport's height: never enlarged. */
export const fitScale = (
  size: { width: number; height: number },
  width: number,
  viewport: number,
  maxHeight = Number.POSITIVE_INFINITY,
): number =>
  Math.min(
    1,
    width > 0 ? width / size.width : 1,
    Math.max(viewport - RESERVED_HEIGHT, 1) / size.height,
    maxHeight / size.height,
  );

/** The width of `box` and the window's height, followed on resize. */
function useRoom(box: RefObject<HTMLDivElement | null>) {
  const [room, setRoom] = useState({ width: 0, height: window.innerHeight });
  useLayoutEffect(() => {
    const measure = () => setRoom({ width: box.current?.clientWidth ?? 0, height: window.innerHeight });
    measure();
    const observer = new ResizeObserver(measure);
    if (box.current) observer.observe(box.current);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [box]);
  return room;
}

function PlayFrame({ src, title, until, lan, onReady, onPreviewDone, maxHeight }: PlayHostProps) {
  const frame = useRef<HTMLIFrameElement>(null);
  const column = useRef<HTMLDivElement>(null);
  const room = useRoom(column);
  const [state, setState] = useState<FrameState>(INITIAL);
  // The latest callbacks without re-subscribing the listener on every render.
  const callbacks = useRef({ onReady, onPreviewDone });
  callbacks.current = { onReady, onPreviewDone };

  useEffect(() => {
    const listen = (event: MessageEvent) => {
      const own = frame.current?.contentWindow;
      if (own === null || own === undefined || event.source !== own || !isPlayMessage(event.data)) return;
      const message = event.data;
      setState((current) => next(current, message, until));
      if (message.type === "READY") callbacks.current.onReady?.();
      if (message.type === "PREVIEW_DONE") callbacks.current.onPreviewDone?.();
    };
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, [until]);

  const { size, error, done } = state;
  // The player draws at the size it reported; the frame keeps it and is scaled as a whole (width and height alike) to
  // fit the column and the window, so nothing scrolls inside the dialog whatever the player does with its canvas.
  const scale = size === null ? 1 : fitScale(size, room.width, room.height, maxHeight);
  const iframe = (
    <iframe
      ref={frame}
      src={src}
      title={title}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      style={{
        display: "block",
        border: 0,
        width: size?.width ?? "100%",
        height: size?.height ?? DEFAULT_PLAY_HEIGHT,
        ...(size === null ? { maxWidth: "100%" } : { transform: `scale(${scale})`, transformOrigin: "0 0" }),
      }}
    />
  );
  return (
    <Flex gap="middle" align="flex-start" wrap>
      <Flex ref={column} vertical gap="small" style={{ flex: "1 1 320px", minWidth: 0 }}>
        {error === null ? null : (
          <Alert type="error" showIcon title={error.message || "试玩器出错"} description={`错误码 ${error.code}`} />
        )}
        <Spin spinning={!done} description={until === "READY" ? "试玩器加载中" : "预览绘制中"}>
          {size === null ? (
            iframe
          ) : (
            // Centred in the column: a narrow player leaves even margins, not a blank right side.
            <div
              data-play-box=""
              style={{ width: size.width * scale, height: size.height * scale, overflow: "hidden", margin: "0 auto" }}
            >
              {iframe}
            </div>
          )}
        </Spin>
      </Flex>
      {lan === undefined ? null : <LanCode lan={lan} />}
    </Flex>
  );
}

/** The LAN entrance of a share: its `lan_url`, or why the LAN listener gives none. */
export function lanOf(share: PlayShareCreated, status: SystemStatus | undefined): PlayLan {
  if (share.lan_url !== null)
    return { url: share.lan_url, caption: `局域网有效至 ${formatAbsolute(share.expires_at)}` };
  const gateway = status?.play_gateway;
  if (gateway === undefined) return { url: null, reason: "正在读取局域网试玩的状态" };
  if (gateway.status === "DISABLED")
    return {
      url: null,
      reason:
        "局域网试玩未开启：在 .env 里设置 ERP4_PLAY_HOST=en0（Wi-Fi 网卡名，启动时取它当前的地址；也可写本机局域网 IP）后重启 api，即可扫码在手机上试玩",
    };
  if (gateway.status === "DOWN")
    return { url: null, reason: `局域网试玩监听故障（${gateway.address ?? "无地址"}），请到系统状态查看` };
  return { url: null, reason: "这次分享没有局域网地址" };
}

export interface PlayButtonProps {
  readonly item: { readonly id: string; readonly title: string };
  /** The item's `actions.play`. */
  readonly action: components["schemas"]["ActionState"];
  readonly session: PlaySession;
  readonly size?: "small" | "middle";
}

export function PlayButton({ item, action, session, size }: PlayButtonProps) {
  const { message } = App.useApp();
  const { player, share } = session;
  // 产品根本没有试玩器时不显示按钮（永久不可用的动作不占位）；其余不能试玩的原因照常置灰并提示（ADR-0034 §2）。
  if (!action.allowed && action.reason_code === "PRODUCT_HAS_NO_PLAYER") return null;
  let reason: string | null = null;
  if (!action.allowed) reason = action.reason ?? "当前不能试玩";
  else if (session.playersError !== null) reason = session.playersError;
  else if (player === null) reason = "试玩器列表里没有这个产品的试玩器";
  return (
    <>
      <Tooltip title={reason}>
        {/* A disabled button gets no pointer events, so the tooltip sits on a wrapper. */}
        <span>
          <Button
            icon={<PlayCircleOutlined />}
            size={size}
            disabled={reason !== null}
            loading={reason === null && session.loading}
            onClick={() => session.start(item.id, (title) => void message.error(title))}
          >
            试玩
          </Button>
        </span>
      </Tooltip>
      {share === null ? null : (
        <Modal open title={`试玩：${item.title}`} width={880} footer={null} onCancel={session.close} destroyOnHidden>
          <PlayHost
            src={share.play_url}
            title={`试玩器：${item.title}`}
            until="READY"
            lan={lanOf(share, session.status)}
          />
        </Modal>
      )}
    </>
  );
}
