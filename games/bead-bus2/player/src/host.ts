// 试玩器这一侧的宿主协议 `erp4.play/1`（ADR-0029 §2）：试玩器只发不收，所以没有入站处理（`event.source` 的核对在
// 宿主那边）。每条消息发出前过 SDK 的严格读取，格式不对在这里就失败，不会在宿主那里静默丢掉。
import { isPlayMessage, type PlayMessageBody, playMessage } from "@erp4/sdk/play";
import { PlayerError } from "./errors.ts";

export interface HostPort {
  postMessage(message: unknown, targetOrigin: string): void;
}

export interface Host {
  send(body: PlayMessageBody): void;
  /** 把错误报成 `ERROR`（任何抛出的值；不是 PlayerError 的用 `PLAYER_FAILED`）。 */
  fail(error: unknown): void;
}

/** `parent` 是 `window.parent`：沙箱 iframe 的源是 "null"，所以目标源写 "*"。 */
export function createHost(parent: HostPort): Host {
  const send = (body: PlayMessageBody): void => {
    const message = playMessage(body);
    if (!isPlayMessage(message)) throw new Error(`host: refusing to send a malformed ${body.type} message`);
    parent.postMessage(message, "*");
  };
  return {
    send,
    fail(error) {
      const code = error instanceof PlayerError ? error.code : "PLAYER_FAILED";
      send({ type: "ERROR", code, message: error instanceof Error ? error.message : String(error) });
    },
  };
}
