// Platform error codes, no prefix (ADR-0040 §1.4). Every process registers them.
import { defineErrors, type ErrorDefinition } from "./definition.ts";

/** Named on its own: the error handler needs it without a registry lookup. */
export const INTERNAL_ERROR = {
  code: "INTERNAL_ERROR",
  status: 500,
  title: "服务内部错误",
  retryable: true,
} as const satisfies ErrorDefinition;

export const PLATFORM_ERRORS = defineErrors([
  { code: "INVALID_REQUEST", status: 400, title: "请求不合法", retryable: false },
  { code: "BATCH_LIMIT_EXCEEDED", status: 400, title: "批量条目数超过上限", retryable: false },
  { code: "NOT_FOUND", status: 404, title: "对象不存在", retryable: false },
  { code: "GAME_NOT_FOUND", status: 404, title: "游戏不存在或已下线", retryable: false },
  { code: "IDEMPOTENCY_KEY_CONFLICT", status: 409, title: "幂等键已用于参数不同的请求", retryable: false },
  {
    code: "PRECONDITION_FAILED",
    status: 412,
    title: "对象已被修改",
    hint: "刷新后在最新内容上重做",
    retryable: false,
  },
  { code: "PAYLOAD_TOO_LARGE", status: 413, title: "上传内容超过上限", retryable: false },
  { code: "VALIDATION_FAILED", status: 422, title: "参数不成立", retryable: false },
  { code: "PRECONDITION_REQUIRED", status: 428, title: "缺少 If-Match 请求头", retryable: false },
  INTERNAL_ERROR,
  // Only on the `m3` branch, while the M3 routes, engine contracts and service methods are declared ahead of their
  // implementation (steps 2–4); deleted with the last stub before the branch merges into main.
  { code: "NOT_IMPLEMENTED", status: 501, title: "尚未实现", retryable: false },
]);

export type PlatformErrorCode = (typeof PLATFORM_ERRORS)[number]["code"];
