// The Gemini adapter (ADR-0042 §7, ADR-0004「音频生成依赖」): Lyria through the official SDK's
// `models.generateContent` and the platform's client (`@erp4/platform/gemini`: no GOOGLE_* / GEMINI_* variable read, no
// `retryOptions` so one call is one request, `fetch` per request, errors classified). Not `interactions.create`
// (default retries and automatic continuation). The call is priced per request: once a response arrived, money was
// spent, whether or not it carried audio. 4xx but 408 is a refusal (nothing spent); 408, 5xx, network errors, timeouts,
// aborts and malformed bodies are unknown outcomes. The provider's message never leaves this file (it may quote the
// request): only status and cause. The first inline part whose media type starts with `audio/` is the clip (same as
// gaa's `_first_audio`); the raw response is kept without the audio bytes.
import { classifyGeminiError, createGeminiClient, type GeminiAccount } from "@erp4/platform/gemini";
import { z } from "zod";
import type { AudioProviderAdapter, ProviderOutcome } from "../application/ports.ts";
import { AUDIO_PROVIDER_TIMEOUT_MS } from "../contract/index.ts";
import { geminiCallCost } from "../domain/pricing.ts";

/** The part of the response read here; everything else is kept verbatim as evidence. */
const Part = z.looseObject({
  text: z.string().optional(),
  inlineData: z.looseObject({ mimeType: z.string().optional(), data: z.string().optional() }).optional(),
});
const Response = z.looseObject({
  candidates: z
    .array(z.looseObject({ content: z.looseObject({ parts: z.array(Part).optional() }).optional() }))
    .optional(),
  usageMetadata: z.unknown().optional(),
});

/** The first inline audio part of any candidate, in order, with its bytes decoded. */
function firstAudio(body: z.output<typeof Response>): { bytes: Uint8Array; media_type: string } | null {
  for (const candidate of body.candidates ?? [])
    for (const part of candidate.content?.parts ?? []) {
      const { data, mimeType } = part.inlineData ?? {};
      if (data === undefined || data === "" || !(mimeType ?? "").startsWith("audio/")) continue;
      const bytes = new Uint8Array(Buffer.from(data, "base64"));
      if (bytes.length > 0) return { bytes, media_type: mimeType as string };
    }
  return null;
}

/** The response as stored: text parts and metadata as received, inline data reduced to its type and size. */
function evidenceOf(model: string, raw: unknown, body: z.output<typeof Response> | null): Uint8Array {
  const candidates = (body?.candidates ?? []).map((candidate) => ({
    ...candidate,
    content:
      candidate.content === undefined
        ? undefined
        : {
            ...candidate.content,
            parts: (candidate.content.parts ?? []).map(({ inlineData, ...part }) => ({
              ...part,
              ...(inlineData === undefined
                ? {}
                : { inlineData: { mimeType: inlineData.mimeType, base64Length: inlineData.data?.length ?? 0 } }),
            })),
          },
  }));
  const { usageMetadata, promptFeedback, modelVersion } = (
    typeof raw === "object" && raw !== null ? raw : {}
  ) as Record<string, unknown>;
  return new TextEncoder().encode(
    JSON.stringify({ provider: "GEMINI", model, modelVersion, promptFeedback, usageMetadata, candidates }),
  );
}

export function createGeminiProvider(
  account: GeminiAccount,
  options: { readonly timeoutMs?: number } = {},
): AudioProviderAdapter {
  const client = createGeminiClient(account, { timeoutMs: options.timeoutMs ?? AUDIO_PROVIDER_TIMEOUT_MS });
  return {
    async generate(request): Promise<ProviderOutcome> {
      let raw: unknown;
      try {
        raw = await client.models.generateContent({ model: request.model, contents: request.prompt });
      } catch (error) {
        const classified = classifyGeminiError(error);
        return classified.kind === "REJECTED"
          ? { kind: "REJECTED", status: classified.status }
          : { kind: "UNKNOWN", cause: classified.cause, status: classified.status };
      }
      // A response arrived: money was spent, priced per call. The audio when the shape is right.
      const parsed = Response.safeParse(raw);
      const body = parsed.success ? parsed.data : null;
      return {
        kind: "RECEIVED",
        audio: body === null ? null : firstAudio(body),
        response: evidenceOf(request.model, raw, body),
        usage: body?.usageMetadata ?? null,
        cost: geminiCallCost(request.model),
      };
    },
  };
}
