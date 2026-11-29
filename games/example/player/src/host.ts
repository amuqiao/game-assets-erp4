// The player's side of `erp4.play/1` (ADR-0029 §2): the player only sends. Every message is checked with the SDK's
// strict reader before it leaves, so a malformed message fails here, not silently at the host.
import { isPlayMessage, type PlayMessageBody, playMessage } from "@erp4/sdk/play";
import { PlayerError } from "./errors.ts";

export interface HostPort {
  postMessage(message: unknown, targetOrigin: string): void;
}

export interface Host {
  send(body: PlayMessageBody): void;
  /** Reports any thrown value as `ERROR` (codes of PlayerErrors kept, anything else is `PLAYER_FAILED`). */
  fail(error: unknown): void;
}

/** `parent` is `window.parent`; the sandboxed page's origin is "null", so the target origin is "*". */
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
