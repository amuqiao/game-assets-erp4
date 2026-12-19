// The OpenAI adapter (ADR-0019 §2, ADR-0004 「M4 依赖」): nothing is read from OPENAI_* variables, OPENAI_CUSTOM_HEADERS
// refuses construction, the SDK never retries, responses are parsed by zod, and errors are classified (4xx but 408
// refused; 408, 5xx, network errors, timeouts and aborts unknown). Requests are answered by msw (AGENTS §6); every
// test builds the adapter first and starts msw after it, so each one also proves `fetch` is looked up per request:
// an SDK holding the `fetch` it saw at construction would bypass the interception (and msw refuses what it does not
// handle, so nothing leaves the process).

import { CUSTOM_HEADERS_VARIABLE, classifyOpenAIError, createOpenAIClient, OpenAI } from "@erp4/platform/openai";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { solidPng } from "../../infrastructure/fake-provider.ts";
import { createOpenAIProvider } from "../../infrastructure/openai-provider.ts";
import { pngSize } from "../../infrastructure/png.ts";

const account = { apiKey: "sk-test-erp4", baseUrl: "https://images.test/v1" };
const request = {
  model: "gpt-image-2.5-flare",
  prompt: "猫",
  size: "1024x1024",
  quality: "low",
  background: "auto",
  references: [],
} as const;
const image = solidPng(1024, 1024, [9, 9, 9]);
const usage = {
  input_tokens: 20,
  output_tokens: 1_000,
  total_tokens: 1_020,
  input_tokens_details: { image_tokens: 0, text_tokens: 20 },
};

const seen: Request[] = [];
/** The multipart bodies `images.edit` sent, read inside the handler (the body is a stream). */
const edits: FormData[] = [];
let answer: () => Response;
const json = (body: unknown, status = 200) => HttpResponse.json(body as never, { status });

const server = setupServer(
  http.post(`${account.baseUrl}/images/generations`, ({ request: sent }) => {
    seen.push(sent.clone());
    return answer();
  }),
  http.post(`${account.baseUrl}/images/edits`, async ({ request: sent }) => {
    seen.push(sent.clone());
    edits.push(await sent.formData());
    return answer();
  }),
);

let listening = false;
function stopMsw() {
  if (listening) server.close();
  listening = false;
}

/** The adapter is built first, then msw starts: only a per-request `fetch` lookup reaches the handler. */
function provider(env: Record<string, string | undefined> = {}) {
  const built = createOpenAIProvider(account, env);
  server.listen({ onUnhandledFrame: "error" });
  listening = true;
  return built;
}

beforeEach(() => {
  seen.length = 0;
  answer = () => json({ created: 1, data: [{ b64_json: Buffer.from(image).toString("base64") }], usage });
});
afterEach(() => {
  stopMsw();
  vi.unstubAllEnvs();
});

test("a response: the image, the usage priced, the raw response without the image data", async () => {
  const outcome = await provider().generate(request);
  expect(seen).toHaveLength(1);
  expect(seen[0]?.url).toBe("https://images.test/v1/images/generations");
  expect(await seen[0]?.json()).toMatchObject({
    model: "gpt-image-2.5-flare",
    prompt: "猫",
    n: 1,
    size: "1024x1024",
    background: "auto",
  });
  if (outcome.kind !== "RECEIVED" || outcome.image === null) throw new Error(`unexpected ${outcome.kind}`);
  expect(pngSize(outcome.image)).toEqual({ width: 1024, height: 1024 });
  expect(outcome.cost).toEqual({ status: "CONFIRMED", micros: { USD: 20 * 5 + 1_000 * 30 } });
  const stored = JSON.parse(new TextDecoder().decode(outcome.response));
  expect(stored).toMatchObject({ provider: "OPENAI", usage });
  expect(stored.data).toBeUndefined();
});

test("with references: images.edit, the references as PNG files in order (ADR-0042 §6)", async () => {
  const first = solidPng(4, 4, [1, 2, 3]);
  const second = solidPng(4, 4, [4, 5, 6]);
  const outcome = await provider().generate({
    ...request,
    references: [
      { sha256: "a".repeat(64), bytes: first },
      { sha256: "b".repeat(64), bytes: second },
    ],
  });
  expect(outcome.kind).toBe("RECEIVED");
  expect(seen).toHaveLength(1);
  expect(seen[0]?.url).toBe("https://images.test/v1/images/edits");
  const form = edits[0] as FormData;
  expect([form.get("model"), form.get("prompt"), form.get("size"), form.get("background")]).toEqual([
    "gpt-image-2.5-flare",
    "猫",
    "1024x1024",
    "auto",
  ]);
  const files = form.getAll("image[]") as File[];
  expect(files.map((f) => f.type)).toEqual(["image/png", "image/png"]);
  expect(await Promise.all(files.map(async (f) => new Uint8Array(await f.arrayBuffer())))).toEqual([first, second]);
});

test("OPENAI_* variables are not read: our key and base URL, no organization or project headers", async () => {
  vi.stubEnv("OPENAI_API_KEY", "sk-from-env");
  vi.stubEnv("OPENAI_BASE_URL", "https://env.invalid/v1");
  vi.stubEnv("OPENAI_ORG_ID", "org-env");
  vi.stubEnv("OPENAI_PROJECT_ID", "proj-env");
  vi.stubEnv("OPENAI_ADMIN_KEY", "admin-env");
  vi.stubEnv("OPENAI_WEBHOOK_SECRET", "whsec-env");
  vi.stubEnv("OPENAI_LOG", "debug");
  await provider().generate(request);
  const sent = seen[0] as Request;
  expect(sent.url.startsWith("https://images.test/v1/")).toBe(true);
  expect(sent.headers.get("authorization")).toBe("Bearer sk-test-erp4");
  expect(sent.headers.get("openai-organization")).toBeNull();
  expect(sent.headers.get("openai-project")).toBeNull();
});

test("OPENAI_CUSTOM_HEADERS refuses construction", () => {
  expect(() => createOpenAIProvider(account, { [CUSTOM_HEADERS_VARIABLE]: "X-Leak: 1" })).toThrow(
    /OPENAI_CUSTOM_HEADERS is set/,
  );
});

test("the SDK never retries: one request for a 500, a 408 and a network error", async () => {
  const client = createOpenAIClient(account, { timeoutMs: 1_000 }, {});
  expect(client.maxRetries).toBe(0);
  const cases: [() => Response, unknown][] = [
    [() => json({ error: { message: "boom" } }, 500), { kind: "UNKNOWN", cause: "SERVER", status: 500 }],
    [() => json({ error: { message: "slow" } }, 408), { kind: "UNKNOWN", cause: "SERVER", status: 408 }],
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

test.each([400, 401, 403, 404, 409, 422, 429])("HTTP %i is a refusal (nothing spent)", async (status) => {
  answer = () => json({ error: { message: "no" } }, status);
  expect(await provider().generate(request)).toEqual({ kind: "REJECTED", status });
  expect(seen).toHaveLength(1);
});

describe("responses are parsed, not trusted", () => {
  test("a malformed body still counts as received (money spent), without an image, priced from its usage", async () => {
    answer = () => json({ created: "x", data: "nope", usage });
    const outcome = await provider().generate(request);
    expect(outcome).toMatchObject({ kind: "RECEIVED", image: null, cost: { status: "CONFIRMED" } });
  });

  test("no usage → the cost is PENDING", async () => {
    answer = () => json({ created: 1, data: [{ b64_json: Buffer.from(image).toString("base64") }] });
    expect(await provider().generate(request)).toMatchObject({ kind: "RECEIVED", cost: { status: "PENDING" } });
  });

  test("a body that is not JSON is an unknown outcome", async () => {
    answer = () => new HttpResponse("<html>", { status: 200, headers: { "content-type": "application/json" } });
    expect(await provider().generate(request)).toMatchObject({ kind: "UNKNOWN" });
  });
});

test("the two abort kinds are told apart, both unknown", () => {
  expect(classifyOpenAIError(new OpenAI.APIConnectionTimeoutError())).toEqual({
    kind: "UNKNOWN",
    cause: "TIMEOUT",
    status: null,
  });
  expect(classifyOpenAIError(new OpenAI.APIUserAbortError())).toEqual({
    kind: "UNKNOWN",
    cause: "ABORTED",
    status: null,
  });
  expect(classifyOpenAIError(new OpenAI.APIConnectionError({ message: "reset" }))).toMatchObject({ cause: "NETWORK" });
});

test.each([false, true])(
  "custom portrait dimensions reach the provider unchanged, references=%s",
  async (referenced) => {
    const outcome = await provider().generate({
      ...request,
      size: "1024x2048",
      references: referenced ? [{ sha256: "a".repeat(64), bytes: image }] : [],
    });
    expect(outcome.kind).toBe("RECEIVED");
    expect(seen).toHaveLength(1);
    if (referenced) expect(edits.at(-1)?.get("size")).toBe("1024x2048");
    else expect(await seen[0]?.json()).toMatchObject({ size: "1024x2048" });
  },
);
