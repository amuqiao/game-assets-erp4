// The Gemini adapter (ADR-0042 §7, ADR-0004「音频生成依赖」): the Interactions API, nothing read from GOOGLE_* / GEMINI_*
// variables, the key in a header only with the `Api-Revision` header, the SDK never retries (a 503 is exactly one
// request), the first audio content is the clip (raw L16 from TTS wrapped as WAV), a response without one is received
// (money spent) with its cost (per call for Lyria, per token for TTS), and errors are classified (4xx but 408 refused; 408,
// 5xx, network errors, timeouts unknown). Requests are answered by msw (AGENTS §6); every test builds the adapter first and
// starts msw after it, so each one also proves `fetch` is looked up per request.

import { classifyGeminiError } from "@erp4/platform/gemini";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { AudioRequest } from "../../application/ports.ts";
import { createGeminiProvider } from "../../infrastructure/gemini-provider.ts";
import { evidenceRequest, lyriaPrompt, renderRequest, wrapPcm16 } from "../../infrastructure/gemini-render.ts";

const account = { apiKey: "gk-test-erp4", baseUrl: "https://audio.test" };
const NOW = new Date("2026-12-14T00:00:00Z");
const music = (over: Partial<AudioRequest["params"]> = {}, model = "lyria-3-clip-preview"): AudioRequest => ({
  model,
  params: { type: "MUSIC", prompt: "a calm piano loop", duration_ms: 30_000, ...over },
  references: [],
});
const request = music();
const CLIP = new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4]);
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
const clipBody = (extra: Record<string, unknown> = {}) => ({
  id: "i1",
  status: "completed",
  steps: [
    {
      type: "model_output",
      content: [
        { type: "text", text: "[0:00 - 0:30] calm piano" },
        { type: "audio", mime_type: "audio/mp3", data: b64(CLIP) },
      ],
    },
  ],
  usage: { total_input_tokens: 5 },
  ...extra,
});

const seen: Request[] = [];
let answer: () => Response | Promise<Response>;
const json = (body: unknown, status = 200) => HttpResponse.json(body as never, { status });

const server = setupServer(
  http.post("https://audio.test/v1beta/*", ({ request: sent }) => {
    seen.push(sent.clone());
    return answer();
  }),
);

let listening = false;
function stopMsw() {
  if (listening) server.close();
  listening = false;
}

/** The adapter is built first, then msw starts: only a per-request `fetch` lookup reaches the handler. */
function provider() {
  const built = createGeminiProvider(account, { now: () => NOW });
  server.listen({ onUnhandledFrame: "error" });
  listening = true;
  return built;
}

beforeEach(() => {
  seen.length = 0;
  answer = () => json(clipBody());
});
afterEach(() => {
  stopMsw();
  vi.unstubAllEnvs();
});

test("a response: the clip as returned, the call priced per call, the evidence with the request and without the audio data", async () => {
  const outcome = await provider().generate(request);
  expect(seen).toHaveLength(1);
  expect(seen[0]?.url).toBe("https://audio.test/v1beta/interactions");
  expect(seen[0]?.headers.get("api-revision")).toBe("2026-05-20");
  const body = (await seen[0]?.json()) as Record<string, unknown>;
  expect(body).toMatchObject({
    model: "lyria-3-clip-preview",
    input: expect.stringContaining("a calm piano loop"),
    store: false,
  });
  expect(body).not.toHaveProperty("previous_interaction_id");
  expect(body).not.toHaveProperty("background");
  if (outcome.kind !== "RECEIVED" || outcome.audio === null) throw new Error(`unexpected ${outcome.kind}`);
  expect(outcome.audio.media_type).toBe("audio/mp3");
  expect([...outcome.audio.bytes]).toEqual([...CLIP]);
  expect(outcome.text).toContain("calm piano");
  expect(outcome.cost).toEqual({ status: "CONFIRMED", micros: { USD: 40_000 } });
  const stored = JSON.parse(new TextDecoder().decode(outcome.response));
  expect(stored).toMatchObject({ provider: "GEMINI", model: "lyria-3-clip-preview", original_media_type: "audio/mp3" });
  expect(stored.request.input).toContain("a calm piano loop");
  expect(JSON.stringify(stored)).not.toContain(b64(CLIP));
  expect(stored.response.steps[0].content[1]).toMatchObject({ type: "audio", base64Length: b64(CLIP).length });
});

test("lyria-3.5 and lyria-3-pro-preview are priced at their own table entries", async () => {
  expect(await provider().generate(music({}, "lyria-3.5"))).toMatchObject({
    cost: { status: "CONFIRMED", micros: { USD: 80_000 } },
  });
  stopMsw();
  expect(await provider().generate(music({}, "lyria-3-pro-preview"))).toMatchObject({
    cost: { status: "CONFIRMED", micros: { USD: 80_000 } },
  });
});

test("TTS: raw L16 PCM is wrapped as WAV, the original media type is kept, the cost comes from the token usage", async () => {
  const pcm = new Uint8Array([1, 0, 2, 0, 3, 0, 4, 0]);
  answer = () =>
    json({
      id: "i2",
      status: "completed",
      steps: [
        { type: "model_output", content: [{ type: "audio", mime_type: "audio/L16;rate=24000", data: b64(pcm) }] },
      ],
      usage: { total_input_tokens: 1000, output_tokens_by_modality: [{ modality: "audio", tokens: 2000 }] },
    });
  const voice: AudioRequest = {
    model: "gemini-3.8-flash-tts",
    params: { type: "VOICE", prompt: "Hello there", style: "Say warmly", speakers: [{ name: "Ann", voice: "Kore" }] },
    references: [],
  };
  const outcome = await provider().generate(voice);
  const body = (await seen[0]?.json()) as { input: string; generation_config: { speech_config: unknown } };
  expect(body.input).toBe("Say warmly: Hello there");
  expect(body.generation_config.speech_config).toEqual([{ voice: "Kore" }]);
  if (outcome.kind !== "RECEIVED" || outcome.audio === null) throw new Error(`unexpected ${outcome.kind}`);
  expect(outcome.audio.media_type).toBe("audio/wav");
  const wav = Buffer.from(outcome.audio.bytes);
  expect(wav.subarray(0, 4).toString()).toBe("RIFF");
  expect(wav.readUInt32LE(24)).toBe(24_000);
  expect([...wav.subarray(44)]).toEqual([...pcm]);
  expect(JSON.parse(new TextDecoder().decode(outcome.response)).original_media_type).toBe("audio/L16;rate=24000");
  // 1000 text tokens at 0.5 + 2000 audio tokens at 9 (micros per token, 2026 prices).
  expect(outcome.cost).toEqual({ status: "CONFIRMED", micros: { USD: 18_500 } });
});

test("TTS without a usage block is received with a PENDING cost; L16 without a rate is received without audio", async () => {
  const content = (mime: string) => ({
    id: "i3",
    status: "completed",
    steps: [{ type: "model_output", content: [{ type: "audio", mime_type: mime, data: b64(new Uint8Array([1, 0])) }] }],
  });
  const voice: AudioRequest = {
    model: "gemini-3.8-flash-tts",
    params: { type: "VOICE", prompt: "Hi" },
    references: [],
  };
  answer = () => json(content("audio/L16;rate=24000"));
  expect(await provider().generate(voice)).toMatchObject({ kind: "RECEIVED", cost: { status: "PENDING" } });
  stopMsw();
  answer = () => json({ ...content("audio/L16"), usage: { total_input_tokens: 1 } });
  expect(await provider().generate(voice)).toMatchObject({ kind: "RECEIVED", audio: null });
});

test("GOOGLE_* and GEMINI_* variables are not read: our key (header only) and base URL", async () => {
  vi.stubEnv("GOOGLE_API_KEY", "from-env");
  vi.stubEnv("GEMINI_API_KEY", "from-env");
  vi.stubEnv("GOOGLE_GEMINI_BASE_URL", "https://env.invalid");
  vi.stubEnv("GOOGLE_GENAI_USE_VERTEXAI", "true");
  await provider().generate(request);
  const sent = seen[0] as Request;
  expect(sent.url.startsWith("https://audio.test/")).toBe(true);
  expect(sent.url).not.toContain("gk-test-erp4");
  expect(sent.headers.get("x-goog-api-key")).toBe("gk-test-erp4");
});

test("the SDK never retries: one request for a 503, a 500, a 408 and a network error", async () => {
  const cases: [() => Response, unknown][] = [
    [
      () => json({ error: { code: 503, message: "busy", status: "UNAVAILABLE" } }, 503),
      { kind: "UNKNOWN", cause: "SERVER", status: 503 },
    ],
    [
      () => json({ error: { code: 500, message: "boom", status: "INTERNAL" } }, 500),
      { kind: "UNKNOWN", cause: "SERVER", status: 500 },
    ],
    [
      () => json({ error: { code: 408, message: "slow", status: "DEADLINE_EXCEEDED" } }, 408),
      { kind: "UNKNOWN", cause: "SERVER", status: 408 },
    ],
    [() => HttpResponse.error(), { kind: "UNKNOWN", cause: "NETWORK", status: null }],
  ];
  for (const [respond, expected] of cases) {
    seen.length = 0;
    answer = respond;
    expect(await provider().generate(request)).toEqual(expected);
    expect(seen).toHaveLength(1);
    stopMsw();
  }
});

test.each([400, 401, 403, 404, 429])("HTTP %i is a refusal (nothing spent), one request", async (status) => {
  answer = () => json({ error: { code: status, message: "no", status: "INVALID_ARGUMENT" } }, status);
  expect(await provider().generate(request)).toEqual({ kind: "REJECTED", status });
  expect(seen).toHaveLength(1);
});

describe("responses are parsed, not trusted", () => {
  test("a response without an audio content (only the lyrics text) is received, priced, with no audio", async () => {
    answer = () =>
      json({
        id: "i",
        status: "completed",
        steps: [{ type: "model_output", content: [{ type: "text", text: "[verse] la" }] }],
      });
    expect(await provider().generate(request)).toMatchObject({
      kind: "RECEIVED",
      audio: null,
      text: "[verse] la",
      cost: { status: "CONFIRMED", micros: { USD: 40_000 } },
    });
  });

  test("an empty audio content, no steps, or a body of another shape is received without audio (money was spent)", async () => {
    for (const body of [
      { steps: [{ type: "model_output", content: [{ type: "audio", mime_type: "audio/mp3", data: "" }] }] },
      {},
      { steps: "nope" },
    ]) {
      answer = () => json(body);
      expect(await provider().generate(request)).toMatchObject({ kind: "RECEIVED", audio: null });
      stopMsw();
    }
  });

  test("a body that is not JSON is an unknown outcome", async () => {
    answer = () => new HttpResponse("<html>", { status: 200, headers: { "content-type": "application/json" } });
    expect(await provider().generate(request)).toMatchObject({ kind: "UNKNOWN" });
  });
});

describe("rendering the structured parameters", () => {
  test("a Lyria prompt carries each given field the way the model's documentation writes it", () => {
    const text = lyriaPrompt(
      music(
        {
          bpm: 120,
          musical_key: "G major",
          instrumental: true,
          vocals: "warm choir",
          sections: [
            { start_ms: 0, end_ms: 10_000, text: "soft intro" },
            { start_ms: 10_000, end_ms: 70_000, text: "full band" },
          ],
          lyrics: "[Verse]\nla la\n[Chorus]\nhey",
        },
        "lyria-3.5",
      ),
    );
    expect(text).toContain("120 BPM, in G major.");
    expect(text).toContain("Instrumental only, no vocals.");
    expect(text).toContain("Vocals: warm choir.");
    expect(text).toContain("[0:00 - 0:10] soft intro");
    expect(text).toContain("[0:10 - 1:10] full band");
    expect(text).toContain("Lyrics:\n[Verse]\nla la\n[Chorus]\nhey");
    expect(text).toContain("Length: about 30 seconds.");
    // A fixed-length model is not told a length.
    expect(lyriaPrompt(request)).not.toContain("Length:");
  });

  test("reference images go in as image contents; the evidence keeps their digests, not their bytes", () => {
    const withReferences: AudioRequest = {
      ...request,
      params: { ...request.params, output_format: "WAV" },
      references: [{ sha256: "a".repeat(64), bytes: new Uint8Array([1, 2, 3]) }],
    };
    const body = renderRequest(withReferences);
    expect(body.input).toEqual([
      { type: "text", text: expect.stringContaining("a calm piano loop") },
      { type: "image", mime_type: "image/png", data: b64(new Uint8Array([1, 2, 3])) },
    ]);
    expect(body.response_format).toEqual({ type: "audio", mime_type: "audio/wav" });
    expect(JSON.stringify(evidenceRequest(body, withReferences))).toContain("a".repeat(64));
    expect(JSON.stringify(evidenceRequest(body, withReferences))).not.toContain(b64(new Uint8Array([1, 2, 3])));
  });

  test("two speakers are named in the speech config", () => {
    const body = renderRequest({
      model: "gemini-3.8-flash-tts",
      params: {
        type: "VOICE",
        prompt: "Ann: hi\nBo: hello",
        speakers: [
          { name: "Ann", voice: "Kore" },
          { name: "Bo", voice: "Puck" },
        ],
      },
      references: [],
    });
    expect(body.generation_config).toEqual({
      speech_config: [
        { speaker: "Ann", voice: "Kore" },
        { speaker: "Bo", voice: "Puck" },
      ],
    });
  });

  test("a WAV wrapper has the 44-byte header the PCM needs", () => {
    const wav = Buffer.from(wrapPcm16(new Uint8Array(10), 24_000));
    expect(wav.length).toBe(54);
    expect(wav.readUInt32LE(40)).toBe(10);
    expect(wav.readUInt32LE(28)).toBe(48_000);
  });
});

describe("error classification", () => {
  const named = (name: string, extra: object = {}) => Object.assign(new Error("x"), { name, ...extra });
  test("the SDK's timeout, abort and connection errors are unknown outcomes with their own cause", () => {
    expect(classifyGeminiError(named("APIConnectionTimeoutError"))).toEqual({
      kind: "UNKNOWN",
      cause: "TIMEOUT",
      status: null,
    });
    expect(classifyGeminiError(named("APIUserAbortError"))).toEqual({
      kind: "UNKNOWN",
      cause: "ABORTED",
      status: null,
    });
    expect(classifyGeminiError(named("APIConnectionError"))).toEqual({
      kind: "UNKNOWN",
      cause: "NETWORK",
      status: null,
    });
    expect(classifyGeminiError(new SyntaxError("not json"))).toEqual({
      kind: "UNKNOWN",
      cause: "MALFORMED",
      status: null,
    });
  });
});
