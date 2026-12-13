// @erp4/platform/gemini（ADR-0042 §7、ADR-0004「音频生成依赖」）：调用 Google Gemini API 的客户端只在这里构造，规则与
// `@erp4/platform/openai` 对称（读过 @google/genai 3.6.1 `dist/node/index.mjs` 的构造函数、`apiCall`、`getEnv`）：
// - 显式传 `apiKey`、`vertexai: false`、`apiVersion`、`httpOptions.baseUrl`：SDK 只在这几项为 `undefined` 时才读
//   `GOOGLE_API_KEY` / `GEMINI_API_KEY` / `GOOGLE_GENAI_USE_VERTEXAI` / `GOOGLE_GENAI_USE_ENTERPRISE` /
//   `GOOGLE_GEMINI_BASE_URL` / `GOOGLE_GENAI_API_VERSION`；`GOOGLE_CLOUD_PROJECT` / `LOCATION` 只在 Vertex 下生效；
// - 不传 `retryOptions`：`models.generateContent` 此时只发一次（`apiCall` 不进 p-retry），重试由引擎决定（ADR-0015 §5）；
//   不用 `interactions.create`：它走另一套客户端，默认 `maxRetries: 4` 并自动续传（ADR-0042 §7）；
// - `timeout` 是每次请求的中止计时（内部 AbortController，到点 `abort()`，fetch 抛 `AbortError`）；
// - `fetch` 每次请求时取 `globalThis.fetch`（msw 能拦截）；
// - 密钥只进请求头 `x-goog-api-key`，不进 URL；SDK 的错误消息是响应体 JSON，可能引用请求，调用方只取状态码与归类，
//   消息不出适配器。
import { ApiError, GoogleGenAI } from "@google/genai";

/** 平台配置里的 Gemini 账号（ERP4_GEMINI_API_KEY、ERP4_GEMINI_BASE_URL）。 */
export interface GeminiAccount {
  readonly apiKey: string;
  readonly baseUrl: string | null;
}

export const GEMINI_DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com";

/** Gemini API 的版本：Lyria 3 的 `generateContent` 在 v1beta 下（SDK 默认同此，这里写死以压掉环境变量）。 */
export const GEMINI_API_VERSION = "v1beta";

/** 抛出的错误为何让结果未知。 */
export type GeminiUnknownCause = "TIMEOUT" | "ABORTED" | "NETWORK" | "SERVER" | "MALFORMED";

export type GeminiErrorClass =
  | { readonly kind: "REJECTED"; readonly status: number }
  | { readonly kind: "UNKNOWN"; readonly cause: GeminiUnknownCause; readonly status: number | null };

export interface GeminiClientOptions {
  /** 供应商请求超时（SDK 的 `httpOptions.timeout`）。 */
  readonly timeoutMs: number;
}

/**
 * SDK 抛出的错误怎么归类（同 OpenAI 的口径，ADR-0019 §2）：带状态码的 `ApiError` 4xx（408 除外）是明确拒绝；408、5xx
 * 结果未知；我们不传调用方信号，所以 `AbortError` 只能来自 SDK 的超时计时；fetch 的 `TypeError` 是网络错误；其余
 * （响应不是 JSON 等）归为 MALFORMED。
 */
export function classifyGeminiError(error: unknown): GeminiErrorClass {
  if (error instanceof ApiError) {
    const status = error.status;
    if (status >= 400 && status < 500 && status !== 408) return { kind: "REJECTED", status };
    return { kind: "UNKNOWN", cause: "SERVER", status };
  }
  if (error instanceof Error && error.name === "AbortError") return { kind: "UNKNOWN", cause: "TIMEOUT", status: null };
  if (error instanceof TypeError) return { kind: "UNKNOWN", cause: "NETWORK", status: null };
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
