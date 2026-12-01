// The OpenAI adapter (ADR-0019 §11): the Responses API through the platform's client (`@erp4/platform/openai`: no
// OPENAI_* variable read, no SDK retries, `fetch` per request), one non-streaming request with `store: false`, the
// output format as `text.format` (`json_schema`, `strict: true`, or plain text), `reasoning.effort`, `temperature` and
// `top_p` only when the caller set them (admission already checked them against the model). The response is parsed by
// zod (the SDK does not check it): `status`, the `output_text` / `refusal` parts and `usage` (cached and reasoning
// tokens included). 4xx but 408 is a refusal; 408, 5xx, network errors, timeouts and aborts leave it unavailable; a
// response that came but is cut short (`incomplete`), refused or of another shape is invalid output. The provider's
// message never leaves this file (it may echo the request).
import { classifyOpenAIError, createOpenAIClient, type OpenAIAccount } from "@erp4/platform/openai";
import type OpenAI from "openai";
import { z } from "zod";
import type { TextOutcome, TextProviderAdapter, TextRequest, TextUsage } from "../application/ports.ts";
import { TEXT_PROVIDER_TIMEOUT_MS } from "../contract/index.ts";

const Count = z.int().min(0);

const Usage = z.looseObject({
  input_tokens: Count,
  output_tokens: Count,
  input_tokens_details: z.looseObject({ cached_tokens: Count }).nullish(),
  output_tokens_details: z.looseObject({ reasoning_tokens: Count }).nullish(),
});

const Part = z.looseObject({ type: z.string(), text: z.string().optional(), refusal: z.string().optional() });

/** The part of `Response` used. */
const ResponseShape = z.looseObject({
  status: z.string(),
  output: z.array(z.looseObject({ type: z.string(), content: z.array(Part).optional() })),
});

export function usageOf(raw: unknown): TextUsage | null {
  const parsed = Usage.safeParse(raw);
  if (!parsed.success) return null;
  return {
    input_tokens: parsed.data.input_tokens,
    cached_input_tokens: parsed.data.input_tokens_details?.cached_tokens ?? 0,
    output_tokens: parsed.data.output_tokens,
    reasoning_tokens: parsed.data.output_tokens_details?.reasoning_tokens ?? 0,
  };
}

/** The request body (ADR-0019 §11). */
export function requestBody(request: TextRequest): OpenAI.Responses.ResponseCreateParamsNonStreaming {
  const format: OpenAI.Responses.ResponseFormatTextConfig =
    request.output.kind === "JSON"
      ? { type: "json_schema", name: request.output.name, schema: { ...request.output.schema }, strict: true }
      : { type: "text" };
  return {
    model: request.model,
    input: request.messages.map((m) => ({ role: m.role, content: m.content })),
    text: { format },
    max_output_tokens: request.max_output_tokens,
    store: false,
    stream: false,
    ...(request.reasoning_effort === undefined ? {} : { reasoning: { effort: request.reasoning_effort } }),
    ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
    ...(request.top_p === undefined ? {} : { top_p: request.top_p }),
  };
}

/** Classifies a response that came (a parsed JSON body). */
export function outcomeOf(body: unknown): TextOutcome {
  const usage = usageOf((body as { usage?: unknown } | null)?.usage);
  const parsed = ResponseShape.safeParse(body);
  if (!parsed.success) return { kind: "INVALID", reason: "MALFORMED", usage };
  if (parsed.data.status === "incomplete") return { kind: "INVALID", reason: "INCOMPLETE", usage };
  if (parsed.data.status !== "completed") return { kind: "INVALID", reason: "MALFORMED", usage };
  const parts = parsed.data.output.filter((o) => o.type === "message").flatMap((o) => o.content ?? []);
  if (parts.some((p) => p.type === "refusal")) return { kind: "INVALID", reason: "REFUSED", usage };
  const texts = parts.filter((p) => p.type === "output_text").map((p) => p.text);
  if (texts.length === 0 || texts.some((t) => t === undefined)) return { kind: "INVALID", reason: "MALFORMED", usage };
  return { kind: "COMPLETED", text: texts.join(""), usage };
}

export function createOpenAITextProvider(
  account: OpenAIAccount,
  env: Readonly<Record<string, string | undefined>> = process.env,
): TextProviderAdapter {
  const client = createOpenAIClient(account, { timeoutMs: TEXT_PROVIDER_TIMEOUT_MS }, env);
  return {
    async generate(request, signal) {
      let body: unknown;
      try {
        body = await client.responses.create(requestBody(request), { signal });
      } catch (error) {
        const classified = classifyOpenAIError(error);
        if (classified.kind === "REJECTED") return { kind: "REJECTED", status: classified.status };
        // A body that is not JSON came back: a response, of the wrong shape.
        if (classified.cause === "MALFORMED") return { kind: "INVALID", reason: "MALFORMED", usage: null };
        return { kind: "UNAVAILABLE", cause: classified.cause, status: classified.status };
      }
      return outcomeOf(body);
    },
  };
}
