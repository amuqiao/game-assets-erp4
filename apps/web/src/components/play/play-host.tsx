// The play host (ADR-0029 §2, ADR-0032 §2 `PlayHost`): a game's player in a sandboxed iframe (`allow-scripts`, never
// `allow-same-origin`, so its origin is "null") and the `erp4.play/1` messages it sends. The origin cannot be checked, so
// a message counts only when it comes from this iframe's window and is a well-formed protocol message; anything else is
// ignored. `SIZE` sizes the frame, `ERROR` shows the player's problem, `READY` / `PREVIEW_DONE` end the loading state
// and reach the caller. Beside the frame: the LAN QR code for phones, or why there is none.

import { isPlayMessage, type PlayMessage } from "@erp4/sdk/play";
import { Alert, Flex, QRCode, Spin, Typography } from "antd";
import { type ReactNode, useEffect, useRef, useState } from "react";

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

function PlayFrame({ src, title, until, lan, onReady, onPreviewDone }: PlayHostProps) {
  const frame = useRef<HTMLIFrameElement>(null);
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
  return (
    <Flex gap="middle" align="flex-start" wrap>
      <Flex vertical gap="small" style={{ flex: "1 1 320px", minWidth: 0 }}>
        {error === null ? null : (
          <Alert type="error" showIcon title={error.message || "试玩器出错"} description={`错误码 ${error.code}`} />
        )}
        <Spin spinning={!done} description={until === "READY" ? "试玩器加载中" : "预览绘制中"}>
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
              maxWidth: "100%",
              height: size?.height ?? DEFAULT_PLAY_HEIGHT,
            }}
          />
        </Spin>
      </Flex>
      {lan === undefined ? null : <LanCode lan={lan} />}
    </Flex>
  );
}
