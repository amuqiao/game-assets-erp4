// @erp4/platform/openai (ADR-0019 §2, §8): the OpenAI client every module that calls OpenAI builds (images,
// texts), so its construction rules live in one place:
// - `apiKey`, `baseURL` and `logLevel` passed; `organization`, `project`, `webhookSecret`, `adminAPIKey` null: the SDK
//   falls back to OPENAI_* variables only for `undefined`;
// - OPENAI_CUSTOM_HEADERS cannot be switched off (every line joins every request): building refuses while it is set;
// - `fetch` resolved per call (`globalThis.fetch` at request time, not at construction), so interception set up later
//   still sees the request;
// - `maxRetries: 0` (the SDK silently turns invalid values into 2; the engine decides retries, ADR-0015 §5), `timeout`
//   = the caller's provider timeout;
// - thrown errors classified: 4xx but 408 is a refusal; 408, 5xx, network errors, timeouts, aborts and anything else are
//   unknown. The provider's message never leaves the caller's adapter (it may quote the key or the request).
import OpenAI, { toFile } from "openai";

/** The SDK itself, for adapters and tests: one instance in the workspace, so `instanceof` on its errors holds. */
export { OpenAI, toFile };

/** The OpenAI account from the process configuration (ERP4_OPENAI_API_KEY, ERP4_OPENAI_BASE_URL). */
export interface OpenAIAccount {
  readonly apiKey: string;
  readonly baseUrl: string | null;
}

const DEFAULT_BASE_URL = "https://api.openai.com/v1";

/** The SDK's own retries: always none. */
const MAX_RETRIES = 0;

/** The variable the SDK merges into every request with no way to stop it. */
export const CUSTOM_HEADERS_VARIABLE = "OPENAI_CUSTOM_HEADERS";

/** Why a thrown SDK error left the outcome unknown. */
export type OpenAIUnknownCause = "TIMEOUT" | "ABORTED" | "NETWORK" | "SERVER" | "MALFORMED";

export type OpenAIErrorClass =
  | { readonly kind: "REJECTED"; readonly status: number }
  | { readonly kind: "UNKNOWN"; readonly cause: OpenAIUnknownCause; readonly status: number | null };

/** How a thrown SDK error is classified (ADR-0019 §2, §10). */
export function classifyOpenAIError(error: unknown): OpenAIErrorClass {
  // Timeout before connection error: the timeout error extends it. The two abort kinds are told apart.
  if (error instanceof OpenAI.APIConnectionTimeoutError) return { kind: "UNKNOWN", cause: "TIMEOUT", status: null };
  if (error instanceof OpenAI.APIUserAbortError) return { kind: "UNKNOWN", cause: "ABORTED", status: null };
  if (error instanceof OpenAI.APIConnectionError) return { kind: "UNKNOWN", cause: "NETWORK", status: null };
  if (error instanceof OpenAI.APIError && typeof error.status === "number") {
    const status = error.status;
    if (status >= 400 && status < 500 && status !== 408) return { kind: "REJECTED", status };
    return { kind: "UNKNOWN", cause: "SERVER", status };
  }
  return { kind: "UNKNOWN", cause: "MALFORMED", status: null };
}

export interface OpenAIClientOptions {
  /** The provider request timeout (the SDK's `timeout`). */
  readonly timeoutMs: number;
}

/** Builds the client; throws while OPENAI_CUSTOM_HEADERS is set in `env` (a configuration problem, not a fallback). */
export function createOpenAIClient(
  account: OpenAIAccount,
  options: OpenAIClientOptions,
  env: Readonly<Record<string, string | undefined>> = process.env,
): OpenAI {
  if ((env[CUSTOM_HEADERS_VARIABLE] ?? "").trim() !== "")
    throw new Error(
      `${CUSTOM_HEADERS_VARIABLE} is set: the OpenAI SDK adds its lines to every request and cannot be told not to; unset it`,
    );
  return new OpenAI({
    apiKey: account.apiKey,
    baseURL: account.baseUrl ?? DEFAULT_BASE_URL,
    organization: null,
    project: null,
    webhookSecret: null,
    adminAPIKey: null,
    logLevel: "off",
    maxRetries: MAX_RETRIES,
    timeout: options.timeoutMs,
    fetch: (url, init) => globalThis.fetch(url, init),
  });
}
