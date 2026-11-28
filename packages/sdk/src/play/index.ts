// @erp4/sdk/play: the player ↔ host protocol `erp4.play/1` (ADR-0029 §2), postMessage only. Players send; the host
// sends nothing (players fetch through the play gateway). Browser-safe: no Node APIs, no dependencies.

export const PLAY_PROTOCOL = "erp4.play/1";

export type JsonValue = null | boolean | number | string | readonly JsonValue[] | { readonly [key: string]: JsonValue };

export type PlayMessageBody =
  | { readonly type: "READY" }
  | { readonly type: "SIZE"; readonly width: number; readonly height: number }
  | { readonly type: "ERROR"; readonly code: string; readonly message: string }
  | { readonly type: "EVENT"; readonly name: string; readonly data?: JsonValue }
  | { readonly type: "PREVIEW_DONE" };

export type PlayMessage = { readonly protocol: typeof PLAY_PROTOCOL } & PlayMessageBody;

export type PlayMessageType = PlayMessageBody["type"];

/** A message ready to post to the host (`window.parent.postMessage(playMessage(...), "*")`). */
export function playMessage(body: PlayMessageBody): PlayMessage {
  return { protocol: PLAY_PROTOCOL, ...body };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const isPositiveNumber = (value: unknown): boolean => typeof value === "number" && Number.isFinite(value) && value > 0;
const isText = (value: unknown): boolean => typeof value === "string" && value !== "";

/**
 * Whether `value` is a well-formed protocol message (the host checks `event.source` too: sandboxed iframes have the
 * origin "null"). Unknown fields are refused, like every other contract.
 */
export function isPlayMessage(value: unknown): value is PlayMessage {
  if (!isRecord(value) || value.protocol !== PLAY_PROTOCOL) return false;
  const keys = Object.keys(value).sort().join(",");
  switch (value.type) {
    case "READY":
    case "PREVIEW_DONE":
      return keys === "protocol,type";
    case "SIZE":
      return keys === "height,protocol,type,width" && isPositiveNumber(value.width) && isPositiveNumber(value.height);
    case "ERROR":
      return keys === "code,message,protocol,type" && isText(value.code) && typeof value.message === "string";
    case "EVENT":
      return (keys === "name,protocol,type" || keys === "data,name,protocol,type") && isText(value.name);
    default:
      return false;
  }
}
