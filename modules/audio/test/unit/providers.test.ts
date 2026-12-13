// The static price table, the model dictionary's admission check, and the fake provider (a deterministic canonical WAV
// of the asked duration, seeded by the prompt digest, scripted failures).
import { createHash } from "node:crypto";
import { CANONICAL_SAMPLE_RATE, decodeWav, measureAudio } from "@erp4/sdk/audio";
import { describe, expect, test } from "vitest";
import { hasModel, PROVIDERS, unsupported } from "../../domain/models.ts";
import { FREE_COST, GEMINI_CALL_PRICES_USD_MICROS, geminiCallCost, isFree } from "../../domain/pricing.ts";
import { createFakeProvider, type FakeAction, fakeAudio } from "../../infrastructure/fake-provider.ts";

const request = { model: "fake-audio", kind: "SFX", prompt: "a short bright ping", duration_ms: 800 } as const;
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

describe("pricing", () => {
  test("every Gemini model of the dictionary has a per-call USD price, confirmed", () => {
    const gemini = PROVIDERS.find((p) => p.id === "GEMINI");
    for (const model of gemini?.models ?? []) {
      const cost = geminiCallCost(model.id);
      expect(cost).toEqual({ status: "CONFIRMED", micros: { USD: GEMINI_CALL_PRICES_USD_MICROS[model.id] } });
      expect(isFree(cost)).toBe(false);
    }
    expect(() => geminiCallCost("not-a-model")).toThrow(/No price/);
  });

  test("the fake's free cost is never charged", () => {
    expect(isFree(FREE_COST)).toBe(true);
    expect(isFree({ status: "PENDING", micros: {} })).toBe(false);
  });
});

describe("the model dictionary", () => {
  test("a request within the model's limits is served; one over its duration or prompt limit says which", () => {
    const ok = { kind: "MUSIC", duration_ms: 1000, prompt_length: 10 } as const;
    expect(unsupported("FAKE", "fake-audio", ok)).toEqual([]);
    const tooLong = unsupported("GEMINI", "lyria-3-clip-preview", { ...ok, duration_ms: 90_000 });
    expect(tooLong.map((p) => p.code)).toEqual(["AUDIO_MODEL_UNSUPPORTED"]);
    const verbose = unsupported("GEMINI", "lyria-3-clip-preview", { ...ok, prompt_length: 100_000 });
    expect(verbose.map((p) => p.code)).toEqual(["AUDIO_PROMPT_TOO_LONG"]);
  });

  test("a model belongs to its own provider only; an unknown model is a wiring bug", () => {
    expect(hasModel("FAKE", "fake-audio")).toBe(true);
    expect(hasModel("GEMINI", "fake-audio")).toBe(false);
    expect(() => unsupported("GEMINI", "fake-audio", { kind: "SFX", duration_ms: 1, prompt_length: 1 })).toThrow(
      /no model/,
    );
  });
});

describe("the fake provider", () => {
  test("the same request gives the same bytes; another prompt, kind or duration another clip", () => {
    const first = fakeAudio(request);
    expect(sha(fakeAudio(request))).toBe(sha(first));
    expect(sha(fakeAudio({ ...request, prompt: "a deep thud" }))).not.toBe(sha(first));
    expect(sha(fakeAudio({ ...request, kind: "MUSIC" }))).not.toBe(sha(first));
    expect(sha(fakeAudio({ ...request, duration_ms: 1200 }))).not.toBe(sha(first));
  });

  test("the clip is a canonical WAV: 48 kHz, mono for an effect and stereo for music, about the asked length", () => {
    const sfx = decodeWav(fakeAudio(request));
    expect(sfx.sampleRate).toBe(CANONICAL_SAMPLE_RATE);
    expect(sfx.channels).toHaveLength(1);
    const music = decodeWav(fakeAudio({ ...request, kind: "MUSIC", duration_ms: 5000 }));
    expect(music.channels).toHaveLength(2);
    // Head and tail silence are trimmed to a short margin, so the length stays near the request, never above it.
    const frames = music.channels[0]?.length ?? 0;
    expect(frames).toBeLessThanOrEqual((5000 * CANONICAL_SAMPLE_RATE) / 1000);
    expect(frames).toBeGreaterThan((4500 * CANONICAL_SAMPLE_RATE) / 1000);
    // The clip is audible and measures as a canonical WAV (the game's normalising step takes it from here).
    expect(measureAudio(fakeAudio(request)).loudness_lufs).toBeLessThan(0);
  });

  test("a response carries the clip, a free cost and the request in its raw response", async () => {
    const outcome = await createFakeProvider().generate(request);
    if (outcome.kind !== "RECEIVED" || outcome.audio === null) throw new Error(`unexpected ${outcome.kind}`);
    expect(outcome.audio.media_type).toBe("audio/wav");
    expect(sha(outcome.audio.bytes)).toBe(sha(fakeAudio(request)));
    expect(outcome.cost).toEqual(FREE_COST);
    expect(JSON.parse(new TextDecoder().decode(outcome.response))).toMatchObject({ provider: "FAKE", kind: "SFX" });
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
