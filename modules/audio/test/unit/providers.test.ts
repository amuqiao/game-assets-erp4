// The static price table, the model dictionary's admission check, and the fake provider (a deterministic canonical WAV
// of the asked duration, seeded by the prompt digest, scripted failures).
import { createHash } from "node:crypto";
import { CANONICAL_SAMPLE_RATE, decodeWav, measureAudio } from "@erp4/sdk/audio";
import { describe, expect, test } from "vitest";
import type { AudioRequest } from "../../application/ports.ts";
import { AUDIO_PROVIDER_TIMEOUT_MS } from "../../contract/index.ts";
import { hasModel, MAX_MODEL_TIMEOUT_MS, PROVIDERS, servesType, unsupported } from "../../domain/models.ts";
import { FREE_COST, geminiCost, isFree } from "../../domain/pricing.ts";
import { createFakeProvider, type FakeAction, type FakeFacts, fakeAudio } from "../../infrastructure/fake-provider.ts";

const asked = (over: Partial<AudioRequest["params"]> = {}): AudioRequest => ({
  model: "fake-audio",
  params: { type: "SFX", prompt: "a short bright ping", duration_ms: 800, ...over },
  references: [],
});
const request = asked();
const facts = (over: Partial<FakeFacts> = {}): FakeFacts => ({
  model: "fake-audio",
  type: "SFX",
  prompt: "a short bright ping",
  duration_ms: 800,
  ...over,
});
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

describe("pricing", () => {
  test("every Gemini model of the dictionary has a price in force, confirmed when its usage is known", () => {
    const gemini = PROVIDERS.find((p) => p.id === "GEMINI");
    const at = new Date("2026-12-14T00:00:00Z");
    for (const model of gemini?.models ?? []) {
      const cost = geminiCost(model.id, at, { input_text_tokens: 100, output_audio_tokens: 1000 });
      expect(cost.status).toBe("CONFIRMED");
      expect(isFree(cost)).toBe(false);
    }
    expect(() => geminiCost("not-a-model", at, null)).toThrow(/No price/);
  });

  test("a per-call price ignores usage; a token price needs it (PENDING without) and doubles at its effective date", () => {
    const early = new Date("2026-12-31T23:59:59Z");
    const late = new Date("2027-01-01T00:00:00Z");
    const usage = { input_text_tokens: 1000, output_audio_tokens: 2000 };
    expect(geminiCost("lyria-3.5", early, null)).toEqual({ status: "CONFIRMED", micros: { USD: 80_000 } });
    expect(geminiCost("gemini-3.8-flash-tts", early, null)).toEqual({ status: "PENDING", micros: {} });
    const before = geminiCost("gemini-3.8-flash-tts", early, usage).micros.USD as number;
    const after = geminiCost("gemini-3.8-flash-tts", late, usage).micros.USD as number;
    expect(before).toBeGreaterThan(0);
    expect(after).toBe(before * 2);
    expect(() => geminiCost("lyria-3.5", new Date("2026-01-01T00:00:00Z"), null)).toThrow(/No price/);
  });

  test("the fake's free cost is never charged", () => {
    expect(isFree(FREE_COST)).toBe(true);
    expect(isFree({ status: "PENDING", micros: {} })).toBe(false);
  });
});

describe("the model dictionary", () => {
  const ok = { type: "MUSIC", duration_ms: 1000, prompt_length: 10 } as const;

  test("a request within the model's limits is served; one over its duration or prompt limit says which", () => {
    expect(unsupported("FAKE", "fake-audio", ok)).toEqual([]);
    const tooLong = unsupported("GEMINI", "lyria-3-clip-preview", { ...ok, duration_ms: 90_000 });
    expect(tooLong.map((p) => p.code)).toEqual(["AUDIO_MODEL_UNSUPPORTED"]);
    const verbose = unsupported("GEMINI", "lyria-3-clip-preview", { ...ok, prompt_length: 100_000 });
    expect(verbose.map((p) => p.code)).toEqual(["AUDIO_PROMPT_TOO_LONG"]);
  });

  test("each capability refuses what the model does not take, never silently", () => {
    const tts = (over: object) =>
      unsupported("GEMINI", "gemini-3.8-flash-tts", { type: "VOICE", prompt_length: 5, ...over });
    const lyria = (over: object) => unsupported("GEMINI", "lyria-3.5", { ...ok, ...over });
    expect(tts({})).toEqual([]);
    expect(tts({ speakers: [{ name: "A", voice: "Kore" }] })).toEqual([]);
    expect(tts({ duration_ms: 1000 })).toHaveLength(1);
    expect(tts({ lyrics: "la" })).toHaveLength(1);
    expect(tts({ image_references: 1 })).toHaveLength(1);
    expect(tts({ output_format: "MP3" })).toHaveLength(1);
    expect(tts({ speakers: [{ name: "A", voice: "NoSuchVoice" }] })).toHaveLength(1);
    expect(tts({ speakers: [1, 2, 3].map((n) => ({ name: `S${n}`, voice: "Kore" })) })).toHaveLength(1);
    expect(lyria({ type: "VOICE" })).toHaveLength(1);
    expect(lyria({ style: "calm" })).toHaveLength(1);
    expect(lyria({ speakers: [{ name: "A", voice: "Kore" }] }).length).toBeGreaterThan(0);
    expect(lyria({ image_references: 11 })).toHaveLength(1);
    expect(unsupported("GEMINI", "lyria-3-pro-preview", { ...ok, type: "SFX" })).toHaveLength(1);
  });

  test("a model belongs to its own provider only; an unknown model is a wiring bug", () => {
    expect(hasModel("FAKE", "fake-audio")).toBe(true);
    expect(hasModel("GEMINI", "fake-audio")).toBe(false);
    expect(() => unsupported("GEMINI", "fake-audio", { type: "SFX", duration_ms: 1, prompt_length: 1 })).toThrow(
      /no model/,
    );
  });

  test("the worker's drain bound covers every model's request timeout", () => {
    expect(MAX_MODEL_TIMEOUT_MS).toBeLessThanOrEqual(AUDIO_PROVIDER_TIMEOUT_MS);
  });

  test("a pair's default model must serve its type", () => {
    expect(servesType("GEMINI", "gemini-3.8-flash-tts", "VOICE")).toBe(true);
    expect(servesType("GEMINI", "gemini-3.8-flash-tts", "MUSIC")).toBe(false);
  });
});

describe("the fake provider", () => {
  test("the same request gives the same bytes; another prompt, type or duration another clip", () => {
    const first = fakeAudio(facts());
    expect(sha(fakeAudio(facts()))).toBe(sha(first));
    expect(sha(fakeAudio(facts({ prompt: "a deep thud" })))).not.toBe(sha(first));
    expect(sha(fakeAudio(facts({ type: "MUSIC" })))).not.toBe(sha(first));
    expect(sha(fakeAudio(facts({ duration_ms: 1200 })))).not.toBe(sha(first));
  });

  test("the clip is a canonical WAV: 48 kHz, mono for an effect and stereo for music, about the asked length", () => {
    const sfx = decodeWav(fakeAudio(facts()));
    expect(sfx.sampleRate).toBe(CANONICAL_SAMPLE_RATE);
    expect(sfx.channels).toHaveLength(1);
    const music = decodeWav(fakeAudio(facts({ type: "MUSIC", duration_ms: 5000 })));
    expect(music.channels).toHaveLength(2);
    // Head and tail silence are trimmed to a short margin, so the length stays near the request, never above it.
    const frames = music.channels[0]?.length ?? 0;
    expect(frames).toBeLessThanOrEqual((5000 * CANONICAL_SAMPLE_RATE) / 1000);
    expect(frames).toBeGreaterThan((4500 * CANONICAL_SAMPLE_RATE) / 1000);
    // The clip is audible and measures as a canonical WAV (the game's normalising step takes it from here).
    expect(measureAudio(fakeAudio(facts())).loudness_lufs).toBeLessThan(0);
  });

  test("a response carries the clip, a free cost and the request in its raw response", async () => {
    const outcome = await createFakeProvider().generate(request);
    if (outcome.kind !== "RECEIVED" || outcome.audio === null) throw new Error(`unexpected ${outcome.kind}`);
    expect(outcome.audio.media_type).toBe("audio/wav");
    expect(sha(outcome.audio.bytes)).toBe(sha(fakeAudio(facts())));
    expect(outcome.cost).toEqual(FREE_COST);
    expect(JSON.parse(new TextDecoder().decode(outcome.response))).toMatchObject({ provider: "FAKE", type: "SFX" });
  });

  test("a clip without a duration has a default length; the lyrics come back as the model's text", async () => {
    const plain = asked({ duration_ms: undefined, lyrics: "la la" });
    const outcome = await createFakeProvider().generate(plain);
    if (outcome.kind !== "RECEIVED" || outcome.audio === null) throw new Error(`unexpected ${outcome.kind}`);
    expect(outcome.text).toBe("la la");
    expect(decodeWav(outcome.audio.bytes).channels[0]?.length).toBeGreaterThan(0);
  });

  test("a script decides each request: refusal, unknown outcome, a response without audio, a stand-in price", async () => {
    const paid = { status: "CONFIRMED", micros: { USD: 7 } } as const;
    const fake = (action: FakeAction) => createFakeProvider({ script: async () => action });
    expect(await fake({ kind: "REJECT", status: 429 }).generate(request)).toEqual({ kind: "REJECTED", status: 429 });
    expect(await fake({ kind: "UNKNOWN", cause: "TIMEOUT" }).generate(request)).toEqual({
      kind: "UNKNOWN",
      cause: "TIMEOUT",
      status: null,
    });
    expect(await fake({ kind: "NO_AUDIO", cost: paid }).generate(request)).toMatchObject({
      kind: "RECEIVED",
      audio: null,
      cost: paid,
    });
    expect(await fake({ kind: "AUDIO", cost: paid }).generate(request)).toMatchObject({ kind: "RECEIVED", cost: paid });
  });
});
