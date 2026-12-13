// 假供应商（ADR-0042 §7）：免费、确定性，同模型、同类型、同提示词、同时长得到同样的字节。出规范 WAV（48 kHz 16 位
// PCM）：种子与音高取自「模型、类型、提示词」的 sha256，用 `@erp4/sdk/audio` 的 `synthesize` 合成一小段，重复铺到
// 所要的时长（不给时长为 2 秒），再经 `conformAudio` 定声道与响度、`encodeWav` 写出。音乐立体声，音效与语音单声道；
// 给了歌词就把它当作模型写的文本原样返回。
// 不会被悄悄选中：游戏在设置里选它。测试经 `script` 按请求编排失败（拒绝、结果未知、缺音频或等待）。
import { createHash } from "node:crypto";
import { CANONICAL_SAMPLE_RATE, conformAudio, encodeWav, type Pcm, synthesize } from "@erp4/sdk/audio";
import type { AudioProviderAdapter, AudioRequest, ProviderOutcome, UnknownCause } from "../application/ports.ts";
import type { AudioType } from "../contract/schemas.ts";
import { type CallCost, FREE_COST } from "../domain/pricing.ts";

export type FakeAction =
  /** The clip; `cost` stands in for a paid provider's (free when absent). */
  | { readonly kind: "AUDIO"; readonly cost?: CallCost }
  | { readonly kind: "REJECT"; readonly status: number }
  | { readonly kind: "UNKNOWN"; readonly cause: UnknownCause }
  /** A response without an audio part (charged `cost`, free when absent). */
  | { readonly kind: "NO_AUDIO"; readonly cost?: CallCost };

export interface FakeProviderOptions {
  /** Decides each request's outcome (and may wait first); the clip when it returns nothing. */
  readonly script?: (request: AudioRequest) => Promise<FakeAction | undefined>;
}

export const FAKE_MEDIA_TYPE = "audio/wav";

/** One synthesised block is at most this long; longer clips repeat it. */
const BLOCK_SECONDS = 2;
const ATTACK_SECONDS = 0.01;
const RELEASE_SECONDS = 0.05;
/** Constants of the fake's own normalisation: a fixed, plausible loudness, not a game's tokens. */
const FAKE_CONFORM = {
  target_lufs: -16,
  true_peak_ceiling_db: -1,
  max_limiter_gain_db: 8,
  max_head_silence_ms: 50,
  max_tail_silence_ms: 50,
} as const;

/** Two partials whose pitch and spread come from the digest: the same request always plays the same notes. */
function block(request: FakeFacts, seconds: number): Pcm {
  const digest = createHash("sha256").update(`${request.model}\n${request.type}\n${request.prompt}`).digest();
  const seed = digest.readUInt32BE(0);
  const base = 220 * 2 ** (((digest[4] as number) / 255) * 2);
  const second = base * (1 + (digest[5] as number) / 255);
  const hold = Math.max(0, seconds - ATTACK_SECONDS - RELEASE_SECONDS);
  const layer = (frequency: number, gain: number) => ({
    source: "sine" as const,
    duration_seconds: seconds,
    frequency_hz: frequency,
    attack_seconds: ATTACK_SECONDS,
    hold_seconds: hold,
    decay_seconds: RELEASE_SECONDS,
    gain_db: gain,
  });
  return synthesize({ duration_seconds: seconds, layers: [layer(base, 0), layer(second, -6)], seed });
}

/** What the fake's clip depends on. */
export interface FakeFacts {
  readonly model: string;
  readonly type: AudioType;
  readonly prompt: string;
  readonly duration_ms?: number | undefined;
}

/** The length of a clip asked without one. */
export const FAKE_DEFAULT_DURATION_MS = 2000;

/** The facts of a request the clip depends on. */
export const factsOf = (request: AudioRequest): FakeFacts => ({
  model: request.model,
  type: request.params.type,
  prompt: request.params.prompt,
  duration_ms: request.params.duration_ms,
});

/** A canonical WAV of `duration_ms`, deterministic for the request (the clip a `AUDIO` action returns). */
export function fakeAudio(request: FakeFacts): Uint8Array {
  const durationMs = request.duration_ms ?? FAKE_DEFAULT_DURATION_MS;
  const seconds = Math.min(BLOCK_SECONDS, durationMs / 1000);
  const unit = block(request, Math.max(0.05, seconds));
  const frames = Math.round((durationMs * CANONICAL_SAMPLE_RATE) / 1000);
  const channels = unit.channels.map((source) => {
    const out = new Float32Array(frames);
    for (let i = 0; i < frames; i += 1) out[i] = source[i % source.length] as number;
    return out;
  });
  const { pcm } = conformAudio(
    { sampleRate: CANONICAL_SAMPLE_RATE, channels },
    { ...FAKE_CONFORM, channels: request.type === "MUSIC" ? 2 : 1, max_duration_ms: durationMs },
  );
  return encodeWav(pcm);
}

export function createFakeProvider(options: FakeProviderOptions = {}): AudioProviderAdapter {
  return {
    async generate(request): Promise<ProviderOutcome> {
      const action = (await options.script?.(request)) ?? { kind: "AUDIO" };
      const response = (extra: Record<string, unknown> = {}) =>
        new TextEncoder().encode(
          JSON.stringify({
            provider: "FAKE",
            model: request.model,
            type: request.params.type,
            duration_ms: request.params.duration_ms ?? null,
            ...extra,
          }),
        );
      switch (action.kind) {
        case "REJECT":
          return { kind: "REJECTED", status: action.status };
        case "UNKNOWN":
          return { kind: "UNKNOWN", cause: action.cause, status: null };
        case "NO_AUDIO":
          return {
            kind: "RECEIVED",
            audio: null,
            text: null,
            response: response({ parts: [] }),
            usage: null,
            cost: action.cost ?? FREE_COST,
          };
        case "AUDIO":
          return {
            kind: "RECEIVED",
            audio: { bytes: fakeAudio(factsOf(request)), media_type: FAKE_MEDIA_TYPE },
            text: request.params.lyrics ?? null,
            response: response({
              text: request.params.lyrics ?? null,
              references: request.references.map((r) => r.sha256),
            }),
            usage: null,
            cost: action.cost ?? FREE_COST,
          };
      }
    },
  };
}
