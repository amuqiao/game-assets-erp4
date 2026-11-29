// Error codes of the play module (ADR-0040 §2.7, ADR-0029 §3): problem codes of P1–P3 and the gateway W1–W3, and the
// reason codes of a share's `actions.revoke` (the same code serves both). ITEM_DELETED (items) is reused, not repeated.
// The gateway answers 404 PLAY_SHARE_NOT_FOUND for every bad token (missing, malformed, unknown, expired, revoked).
import { defineErrors } from "@erp4/platform";

export const PLAY_ERRORS = defineErrors([
  { code: "PLAYER_NOT_FOUND", status: 422, title: "试玩器不存在", retryable: false },
  { code: "PLAYER_PRODUCT_MISMATCH", status: 422, title: "试玩器不支持这个件的产品", retryable: false },
  { code: "PLAYER_USE_MISMATCH", status: 422, title: "试玩器不支持这个用途", retryable: false },
  { code: "PLAY_SHARE_ALREADY_REVOKED", status: 409, title: "分享已撤销", retryable: false },
  { code: "PLAY_SHARE_EXPIRED", status: 409, title: "分享已过期", retryable: false },
  { code: "PLAY_SHARE_NOT_FOUND", status: 404, title: "试玩链接无效或已失效", retryable: false },
  { code: "PLAY_ITEM_DELETED", status: 410, title: "分享的件已删除", retryable: false },
  { code: "PLAY_SOURCE_NOT_FOUND", status: 404, title: "件没有这个来源", retryable: false },
]);

export type PlayErrorCode = (typeof PLAY_ERRORS)[number]["code"];
