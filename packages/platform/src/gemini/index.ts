// @erp4/platform/gemini（ADR-0042 §7、ADR-0004「音频生成依赖」）：调用 Google Gemini API 的客户端只在这里构造，规则与
// `@erp4/platform/openai` 对称（读过 @google/genai 3.6.1 `dist/node/index.mjs` 的构造函数、Interactions 客户端与 `getEnv`）：
// - 显式传 `apiKey`、`vertexai: false`、`apiVersion`、`httpOptions.baseUrl`：SDK 只在这几项为 `undefined` 时才读
//   `GOOGLE_API_KEY` / `GEMINI_API_KEY` / `GOOGLE_GENAI_USE_VERTEXAI` / `GOOGLE_GENAI_USE_ENTERPRISE` /
//   `GOOGLE_GEMINI_BASE_URL` / `GOOGLE_GENAI_API_VERSION`；`GOOGLE_CLOUD_PROJECT` / `LOCATION` 只在 Vertex 下生效；
// - 入口是 Interactions API（`client.interactions.create`，`POST /v1beta/interactions`），官方文档只在这个入口写了 Lyria 与
//   TTS；它默认 `maxRetries: 4` 并自动续传，所以每次调用必须带 `INTERACTION_REQUEST_OPTIONS`（`maxRetries: 0`、请求头
//   `Api-Revision`）并在入参里写 `store: false`、`automatic_continuation: false`，不用后台：一次调用就是一个请求，重试
//   只由引擎决定（ADR-0015 §5）；
// - 每次请求的超时由调用方按模型给（`timeout`），到点抛 `APIConnectionTimeoutError`；
// - `fetch` 每次请求时取 `globalThis.fetch`（msw 能拦截）；
// - 密钥只进请求头 `x-goog-api-key`，不进 URL；SDK 的错误消息是响应体 JSON，可能引用请求，调用方只取状态码与归类，
//   消息不出适配器。
import { GoogleGenAI } from "@google/genai";

/** 平台配置里的 Gemini 账号（ERP4_GEMINI_API_KEY、ERP4_GEMINI_BASE_URL）。 */
export interface GeminiAccount {
  readonly apiKey: string;
  readonly baseUrl: string | null;
}

export const GEMINI_DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com";

/** Gemini API 的版本：Interactions 在 v1beta 下（这里写死以压掉环境变量）。 */
export const GEMINI_API_VERSION = "v1beta";

/** Interactions API 的修订（请求头 `Api-Revision`，ADR-0042 §7）。 */
export const GEMINI_INTERACTIONS_REVISION = "2026-05-20";

/** 每次 `interactions.create` 的请求选项（除按模型给的 `timeout`）：不重试，带修订头。 */
export const INTERACTION_REQUEST_OPTIONS = {
  maxRetries: 0,
  headers: { "Api-Revision": GEMINI_INTERACTIONS_REVISION },
} as const;

/** 抛出的错误为何让结果未知。 */
export type GeminiUnknownCause = "TIMEOUT" | "ABORTED" | "NETWORK" | "SERVER" | "MALFORMED";

export type GeminiErrorClass =
  | { readonly kind: "REJECTED"; readonly status: number }
  | { readonly kind: "UNKNOWN"; readonly cause: GeminiUnknownCause; readonly status: number | null };

export interface GeminiClientOptions {
  /** 客户端默认的请求超时（SDK 的 `httpOptions.timeout`）；每次调用再按模型覆盖。 */
  readonly timeoutMs: number;
}

/**
 * SDK 抛出的错误怎么归类（同 OpenAI 的口径，ADR-0019 §2）：Interactions 客户端的 `APIError` 子类带数值 `status`
 * （类本身不导出，按字段识别）：4xx（408 除外）是明确拒绝；408、5xx 结果未知；`APIConnectionTimeoutError` 是 SDK 的超时
 * 计时（我们不传调用方信号）；`APIUserAbortError` 是中止；`APIConnectionError` 是网络错误；其余（响应不是 JSON 等）归为
 * MALFORMED。
 */
export function classifyGeminiError(error: unknown): GeminiErrorClass {
  const named = error instanceof Error ? error.name : "";
  const status = (error as { status?: unknown } | null)?.status;
  if (typeof status === "number") {
    if (status >= 400 && status < 500 && status !== 408) return { kind: "REJECTED", status };
    return { kind: "UNKNOWN", cause: "SERVER", status };
  }
  if (named === "APIConnectionTimeoutError") return { kind: "UNKNOWN", cause: "TIMEOUT", status: null };
  if (named === "APIUserAbortError") return { kind: "UNKNOWN", cause: "ABORTED", status: null };
  if (named === "APIConnectionError" || error instanceof TypeError)
    return { kind: "UNKNOWN", cause: "NETWORK", status: null };
  return { kind: "UNKNOWN", cause: "MALFORMED", status: null };
}

/** 构造客户端：所有会回落到环境变量的参数都显式给出。 */
export function createGeminiClient(account: GeminiAccount, options: GeminiClientOptions): GoogleGenAI {
  return new GoogleGenAI({
    vertexai: false,
    apiKey: account.apiKey,
    apiVersion: GEMINI_API_VERSION,
    httpOptions: {
      baseUrl: account.baseUrl ?? GEMINI_DEFAULT_BASE_URL,
      apiVersion: GEMINI_API_VERSION,
      timeout: options.timeoutMs,
      fetch: (url, init) => globalThis.fetch(url, init),
    },
  });
}
