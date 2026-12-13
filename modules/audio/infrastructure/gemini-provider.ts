// The Gemini adapter (ADR-0042 §7, ADR-0004「音频生成依赖」): Lyria and Gemini TTS through the official SDK's Interactions
// API (`client.interactions.create`) and the platform's client (`@erp4/platform/gemini`: no GOOGLE_* / GEMINI_* variable
// read, `maxRetries: 0`, `store: false`, no automatic continuation, no background, errors classified), so one call is one
// request. The structured parameters are rendered per model (`gemini-render.ts`). Lyria is priced per call, TTS per token:
// once a response arrived, money was spent, whether or not it carried audio. 4xx but 408 is a refusal (nothing spent); 408,
// 5xx, network errors, timeouts, aborts and malformed bodies are unknown outcomes. The provider's message never leaves this
// file (it may quote the request): only status and cause. The first audio content with data is the clip; a raw L16 PCM
// return (TTS) is wrapped as WAV here, the original media type is kept in the evidence document next to the request
// actually sent and the raw response without the audio bytes.
import {
  classifyGeminiError,
  createGeminiClient,
  type GeminiAccount,
  INTERACTION_REQUEST_OPTIONS,
} from "@erp4/platform/gemini";
import { z } from "zod";
import type { AudioProviderAdapter, ProviderOutcome } from "../application/ports.ts";
import { AUDIO_PROVIDER_TIMEOUT_MS } from "../contract/index.ts";
import { modelEntry } from "../domain/models.ts";
import { geminiCost, type TokenUsage } from "../domain/pricing.ts";
import { evidenceRequest, familyOf, rateOf, renderRequest, wrapPcm16 } from "./gemini-render.ts";

const Content = z.looseObject({
  type: z.string().optional(),
  text: z.string().optional(),
  mime_type: z.string().optional(),
  data: z.string().optional(),
  sample_rate: z.number().optional(),
});
const Interaction = z.looseObject({
  steps: z.array(z.looseObject({ type: z.string().optional(), content: z.array(Content).optional() })).optional(),
  output_audio: Content.optional(),
  output_text: z.string().optional(),
  usage: z
    .looseObject({
      total_input_tokens: z.number().optional(),
      total_output_tokens: z.number().optional(),
      output_tokens_by_modality: z
        .array(z.looseObject({ modality: z.string().optional(), tokens: z.number().optional() }))
        .optional(),
    })
    .optional(),
});
type Parsed = z.output<typeof Interaction>;

/** The audio contents with data, in order (the steps first; the SDK's `output_audio` helper repeats the first). */
function audioContents(body: Parsed): z.output<typeof Content>[] {
  const fromSteps = (body.steps ?? []).flatMap((s) => s.content ?? []).filter((c) => c.type === "audio");
  const all = fromSteps.length > 0 ? fromSteps : body.output_audio === undefined ? [] : [body.output_audio];
  return all.filter((c) => c.data !== undefined && c.data !== "");
}

function textOf(body: Parsed): string | null {
  const texts = (body.steps ?? [])
    .flatMap((s) => s.content ?? [])
    .filter((c) => c.type === "text" && c.text !== undefined);
  const text = texts.length > 0 ? texts.map((c) => c.text).join("\n") : (body.output_text ?? "");
  return text === "" ? null : text;
}

/** The usable clip: a file as returned, or raw L16 wrapped as WAV (null when it cannot be read as either). */
function clipOf(content: z.output<typeof Content> | undefined): {
  bytes: Uint8Array;
  media_type: string;
  original_media_type: string;
} | null {
  if (content?.data === undefined) return null;
  const original = content.mime_type ?? "";
  const bytes = new Uint8Array(Buffer.from(content.data, "base64"));
  if (bytes.length === 0 || !original.startsWith("audio/")) return null;
  if (/^audio\/l16/i.test(original)) {
    const rate = rateOf(original) ?? content.sample_rate ?? null;
    return rate === null
      ? null
      : { bytes: wrapPcm16(bytes, rate), media_type: "audio/wav", original_media_type: original };
  }
  return { bytes, media_type: original, original_media_type: original };
}

/** Token usage for a token-priced model: text in, audio out; null without a usage block. */
function tokenUsageOf(body: Parsed | null): TokenUsage | null {
  const usage = body?.usage;
  if (usage === undefined) return null;
  const audio = (usage.output_tokens_by_modality ?? []).filter((m) => m.modality === "audio");
  return {
    input_text_tokens: usage.total_input_tokens ?? 0,
    output_audio_tokens:
      audio.length > 0 ? audio.reduce((sum, m) => sum + (m.tokens ?? 0), 0) : (usage.total_output_tokens ?? 0),
  };
}

/** The raw response for the evidence: contents as received, inline audio data reduced to its type and size. */
function rawEvidence(raw: unknown): unknown {
  if (typeof raw !== "object" || raw === null) return raw;
  const strip = (content: unknown): unknown =>
    typeof content === "object" && content !== null && "data" in content
      ? { ...content, data: undefined, base64Length: String((content as { data?: unknown }).data ?? "").length }
      : content;
  const {
    steps,
    output_audio,
    output_image,
    output_video,
    sdkHttpResponse: _http,
    ...rest
  } = raw as Record<string, unknown>;
  return {
    ...rest,
    steps: Array.isArray(steps)
      ? steps.map((s) =>
          typeof s === "object" && s !== null && Array.isArray((s as { content?: unknown }).content)
            ? { ...s, content: (s as { content: unknown[] }).content.map(strip) }
            : s,
        )
      : steps,
    output_audio: output_audio === undefined ? undefined : strip(output_audio),
  };
}

export interface GeminiProviderOptions {
  /** The clock the price in force is chosen by (the engine's, so tests share it). */
  readonly now?: () => Date;
}

export function createGeminiProvider(
  account: GeminiAccount,
  options: GeminiProviderOptions = {},
): AudioProviderAdapter {
  const now = options.now ?? (() => new Date());
  const client = createGeminiClient(account, { timeoutMs: AUDIO_PROVIDER_TIMEOUT_MS });
  return {
    async generate(request): Promise<ProviderOutcome> {
      const entry = modelEntry("GEMINI", request.model);
      const body = renderRequest(request);
      let raw: unknown;
      try {
        raw = await client.interactions.create(body as never, {
          ...INTERACTION_REQUEST_OPTIONS,
          timeout: entry.timeout_ms,
        });
      } catch (error) {
        const classified = classifyGeminiError(error);
        return classified.kind === "REJECTED"
          ? { kind: "REJECTED", status: classified.status }
          : { kind: "UNKNOWN", cause: classified.cause, status: classified.status };
      }
      // A response arrived: money was spent. The audio when the shape is right.
      const parsed = Interaction.safeParse(raw);
      const parsedBody = parsed.success ? parsed.data : null;
      const clip = parsedBody === null ? null : clipOf(audioContents(parsedBody)[0]);
      const document = {
        provider: "GEMINI",
        model: request.model,
        family: familyOf(request.model),
        request: evidenceRequest(body, request),
        original_media_type: clip?.original_media_type ?? null,
        text: parsedBody === null ? null : textOf(parsedBody),
        response: rawEvidence(raw),
      };
      return {
        kind: "RECEIVED",
        audio: clip === null ? null : { bytes: clip.bytes, media_type: clip.media_type },
        text: document.text,
        response: new TextEncoder().encode(JSON.stringify(document)),
        usage: parsedBody?.usage ?? null,
        cost: geminiCost(request.model, now(), tokenUsageOf(parsedBody)),
      };
    },
  };
}
