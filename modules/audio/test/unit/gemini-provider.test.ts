// The Gemini adapter (ADR-0042 §7, ADR-0004「音频生成依赖」): nothing is read from GOOGLE_* / GEMINI_* variables, the key
// goes in a header only, the SDK never retries (a 503 is exactly one request), the first inline `audio/` part is the clip,
// a response without one is received (money spent) with its per-call cost, and errors are classified (4xx but 408 refused;
// 408, 5xx, network errors, timeouts unknown). Requests are answered by msw (AGENTS §6); every test builds the adapter
// first and starts msw after it, so each one also proves `fetch` is looked up per request.
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createGeminiProvider } from "../../infrastructure/gemini-provider.ts";

const account = { apiKey: "gk-test-erp4", baseUrl: "https://audio.test" };
const request = {
  model: "lyria-3-clip-preview",
  kind: "MUSIC",
  prompt: "a calm piano loop",
  duration_ms: 30_000,
} as const;
const CLIP = new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4]);
const clipBody = (extra: Record<string, unknown> = {}) => ({
  candidates: [
    {
      content: {
        role: "model",
        parts: [
          { text: "[0:00 - 0:30] calm piano" },
          { inlineData: { mimeType: "audio/mpeg", data: Buffer.from(CLIP).toString("base64") } },
        ],
      },
      finishReason: "STOP",
    },
  ],
  usageMetadata: { promptTokenCount: 5, totalTokenCount: 5 },
  modelVersion: "lyria-3-clip-preview",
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
function provider(options: { timeoutMs?: number } = {}) {
  const built = createGeminiProvider(account, options);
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

test("a response: the clip's bytes and media type, the call priced from the table, the raw response without the audio data", async () => {
  const outcome = await provider().generate(request);
  expect(seen).toHaveLength(1);
  expect(seen[0]?.url).toBe("https://audio.test/v1beta/models/lyria-3-clip-preview:generateContent");
  expect(await seen[0]?.json()).toMatchObject({ contents: [{ parts: [{ text: "a calm piano loop" }] }] });
  if (outcome.kind !== "RECEIVED" || outcome.audio === null) throw new Error(`unexpected ${outcome.kind}`);
  expect(outcome.audio.media_type).toBe("audio/mpeg");
  expect([...outcome.audio.bytes]).toEqual([...CLIP]);
  expect(outcome.cost).toEqual({ status: "CONFIRMED", micros: { USD: 40_000 } });
  const stored = JSON.parse(new TextDecoder().decode(outcome.response));
  expect(stored).toMatchObject({
    provider: "GEMINI",
    model: "lyria-3-clip-preview",
    usageMetadata: { promptTokenCount: 5 },
  });
  expect(JSON.stringify(stored)).not.toContain(Buffer.from(CLIP).toString("base64"));
  expect(stored.candidates[0].content.parts[0].text).toContain("calm piano");
  expect(stored.candidates[0].content.parts[1].inlineData).toEqual({
    mimeType: "audio/mpeg",
    base64Length: Buffer.from(CLIP).toString("base64").length,
  });
});

test("lyria-3.5 is priced at its own table entry", async () => {
  expect(await provider().generate({ ...request, model: "lyria-3.5" })).toMatchObject({
    cost: { status: "CONFIRMED", micros: { USD: 80_000 } },
  });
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

test("a request that outlasts the timeout is an unknown outcome (TIMEOUT), sent once", async () => {
  answer = async () => {
    await new Promise((resolve) => setTimeout(resolve, 2_000).unref());
    return json(clipBody());
  };
  expect(await provider({ timeoutMs: 50 }).generate(request)).toEqual({
    kind: "UNKNOWN",
    cause: "TIMEOUT",
    status: null,
  });
  expect(seen).toHaveLength(1);
});

describe("responses are parsed, not trusted", () => {
  test("a response without an audio part (only the lyrics text) is received, priced, with no audio", async () => {
    answer = () => json({ candidates: [{ content: { parts: [{ text: "[verse] la la" }] } }], usageMetadata: {} });
    expect(await provider().generate(request)).toMatchObject({
      kind: "RECEIVED",
      audio: null,
      cost: { status: "CONFIRMED", micros: { USD: 40_000 } },
    });
  });

  test("only an inline part whose media type starts with audio/ counts, the first of them", async () => {
    const part = (mimeType: string, text: string) => ({
      inlineData: { mimeType, data: Buffer.from(text).toString("base64") },
    });
    answer = () =>
      json({
        candidates: [
          { content: { parts: [part("image/png", "png"), part("audio/wav", "first"), part("audio/mpeg", "second")] } },
        ],
      });
    const outcome = await provider().generate(request);
    if (outcome.kind !== "RECEIVED" || outcome.audio === null) throw new Error("expected audio");
    expect(outcome.audio.media_type).toBe("audio/wav");
    expect(new TextDecoder().decode(outcome.audio.bytes)).toBe("first");
  });

  test("an empty audio part, no candidates, or a body of another shape is received without audio (money was spent)", async () => {
    for (const body of [
      { candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/mpeg", data: "" } }] } }] },
      {},
      { candidates: "nope" },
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
