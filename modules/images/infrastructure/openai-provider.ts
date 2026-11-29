// The OpenAI adapter (ADR-0019 §2, ADR-0004 「M4 依赖」 openai row): the official SDK, built so that it reads nothing
// from the environment and never retries by itself, with its responses parsed by zod (the SDK does not check them).
// - `apiKey`, `baseURL` and `logLevel` passed; `organization`, `project`, `webhookSecret`, `adminAPIKey` null: the SDK
//   falls back to OPENAI_* variables only for `undefined`;
// - OPENAI_CUSTOM_HEADERS cannot be switched off (every line joins every request): building refuses while it is set;
// - `fetch` resolved per call (`globalThis.fetch` at request time, not at construction), so interception set up later
//   still sees the request;
// - `maxRetries: 0` (the SDK silently turns invalid values into 2), `timeout` = the provider timeout;
// - 4xx but 408 is a refusal (nothing spent); 408, 5xx, network errors, timeouts, aborts and malformed responses are
//   unknown outcomes. The provider's message never leaves this file (it may quote the key): only status and cause.
import OpenAI from "openai";
import { z } from "zod";
import type { ImageProvider, ProviderOutcome, UnknownCause } from "../application/ports.ts";
import { IMAGE_PROVIDER_TIMEOUT_MS } from "../contract/index.ts";
import { openaiPrice, PENDING_COST, type TokenUsage, tokenCost } from "../domain/pricing.ts";

/** The OpenAI account from the process configuration (ERP4_OPENAI_API_KEY, ERP4_OPENAI_BASE_URL). */
export interface OpenAIAccount {
  readonly apiKey: string;
  readonly baseUrl: string | null;
}

const DEFAULT_BASE_URL = "https://api.openai.com/v1";

/** The SDK's own retries: always none (the engine decides retries, ADR-0015 §5). */
const MAX_RETRIES = 0;

const Usage = z.looseObject({
  input_tokens: z.int().min(0),
  output_tokens: z.int().min(0),
  input_tokens_details: z.looseObject({ image_tokens: z.int().min(0), text_tokens: z.int().min(0) }).optional(),
});

/** The part of `ImagesResponse` used; `data` and `usage` are optional in the SDK's types and checked here. */
const ImagesResponse = z.looseObject({
  data: z.array(z.looseObject({ b64_json: z.string().min(1) })).min(1),
});

/** The variable the SDK merges into every request with no way to stop it. */
export const CUSTOM_HEADERS_VARIABLE = "OPENAI_CUSTOM_HEADERS";

export function usageOf(raw: unknown): TokenUsage | null {
  const parsed = Usage.safeParse(raw);
  if (!parsed.success) return null;
  const imageTokens = parsed.data.input_tokens_details?.image_tokens ?? 0;
  return {
    input_text_tokens: parsed.data.input_tokens - imageTokens,
    input_image_tokens: imageTokens,
    output_tokens: parsed.data.output_tokens,
  };
}

/** How a thrown SDK error is classified (ADR-0019 §2). */
export function classifyError(
  error: unknown,
):
  | { readonly kind: "REJECTED"; readonly status: number }
  | { readonly kind: "UNKNOWN"; readonly cause: UnknownCause; readonly status: number | null } {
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

/** Builds the client; throws while OPENAI_CUSTOM_HEADERS is set in `env` (a configuration problem, not a fallback). */
export function createOpenAIClient(
  account: OpenAIAccount,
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
    timeout: IMAGE_PROVIDER_TIMEOUT_MS,
    fetch: (url, init) => globalThis.fetch(url, init),
  });
}

export function createOpenAIProvider(
  account: OpenAIAccount,
  env: Readonly<Record<string, string | undefined>> = process.env,
): ImageProvider {
  const client = createOpenAIClient(account, env);
  return {
    async generate(request): Promise<ProviderOutcome> {
      let body: unknown;
      try {
        body = await client.images.generate({
          model: request.model,
          prompt: request.prompt,
          n: 1,
          size: request.size,
          quality: request.quality,
          output_format: "png",
        } as OpenAI.Images.ImageGenerateParamsNonStreaming);
      } catch (error) {
        const classified = classifyError(error);
        return classified.kind === "REJECTED"
          ? { kind: "REJECTED", status: classified.status }
          : { kind: "UNKNOWN", cause: classified.cause, status: classified.status };
      }
      // A response arrived: money was spent. Cost from usage when it parses; the image when the shape is right.
      const usage = usageOf((body as { usage?: unknown } | null)?.usage);
      const cost = usage === null ? PENDING_COST : tokenCost(usage, openaiPrice(request.model));
      const parsed = ImagesResponse.safeParse(body);
      const b64 = parsed.success ? parsed.data.data[0]?.b64_json : undefined;
      const image = b64 === undefined ? null : new Uint8Array(Buffer.from(b64, "base64"));
      const { data: _images, ...rest } = (typeof body === "object" && body !== null ? body : {}) as Record<
        string,
        unknown
      >;
      const response = new TextEncoder().encode(JSON.stringify({ provider: "OPENAI", ...rest }));
      return { kind: "RECEIVED", image: image !== null && image.length > 0 ? image : null, response, usage, cost };
    },
  };
}
