// The OpenAI adapter (ADR-0019 §2, ADR-0004 「M4 依赖」 openai row): the official SDK through the platform's client
// (`@erp4/platform/openai`, ADR-0019 §8: no OPENAI_* variable read, no SDK retries, `fetch` per request, errors
// classified), with its responses parsed by zod (the SDK does not check them). 4xx but 408 is a refusal (nothing
// spent); 408, 5xx, network errors, timeouts, aborts and malformed responses are unknown outcomes. The provider's
// message never leaves this file (it may quote the key): only status and cause. A request with reference images goes to
// `images.edit` with the references as PNG files, in order (ADR-0042 §6); without, to `images.generate`.
import { classifyOpenAIError, createOpenAIClient, type OpenAIAccount } from "@erp4/platform/openai";
import type OpenAI from "openai";
import { toFile } from "openai";
import { z } from "zod";
import type { ImageProvider, ProviderOutcome } from "../application/ports.ts";
import { IMAGE_PROVIDER_TIMEOUT_MS } from "../contract/index.ts";
import { openaiPrice, PENDING_COST, type TokenUsage, tokenCost } from "../domain/pricing.ts";

const Usage = z.looseObject({
  input_tokens: z.int().min(0),
  output_tokens: z.int().min(0),
  input_tokens_details: z.looseObject({ image_tokens: z.int().min(0), text_tokens: z.int().min(0) }).optional(),
});

/** The part of `ImagesResponse` used; `data` and `usage` are optional in the SDK's types and checked here. */
const ImagesResponse = z.looseObject({
  data: z.array(z.looseObject({ b64_json: z.string().min(1) })).min(1),
});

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

export function createOpenAIProvider(
  account: OpenAIAccount,
  env: Readonly<Record<string, string | undefined>> = process.env,
): ImageProvider {
  const client = createOpenAIClient(account, { timeoutMs: IMAGE_PROVIDER_TIMEOUT_MS }, env);
  return {
    async generate(request): Promise<ProviderOutcome> {
      let body: unknown;
      try {
        const common = {
          model: request.model,
          prompt: request.prompt,
          n: 1,
          size: request.size,
          quality: request.quality,
          background: request.background,
          output_format: "png",
        } as const;
        body =
          request.references.length === 0
            ? await client.images.generate(common as OpenAI.Images.ImageGenerateParamsNonStreaming)
            : await client.images.edit({
                ...common,
                image: await Promise.all(
                  request.references.map((r, i) => toFile(r.bytes, `reference-${i + 1}.png`, { type: "image/png" })),
                ),
              } as OpenAI.Images.ImageEditParamsNonStreaming);
      } catch (error) {
        const classified = classifyOpenAIError(error);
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
