// The OpenAI text adapter (ADR-0019 §11): the Responses API request (`text.format` json_schema strict, `store: false`,
// the knobs only when set), nothing read from OPENAI_*, OPENAI_CUSTOM_HEADERS refused, one request (no SDK retry),
// the classification (4xx but 408 refused; 408, 5xx, network unavailable; incomplete, refusal and malformed bodies
// invalid) and the usage with cached and reasoning tokens. Requests are answered by msw; each test builds the adapter
// before msw starts, so the request reaching the handler proves `fetch` is looked up per request.
import { CUSTOM_HEADERS_VARIABLE } from "@erp4/platform/openai";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { TextRequest } from "../../application/ports.ts";
import { createOpenAITextProvider } from "../../infrastructure/openai-provider.ts";

const account = { apiKey: "sk-test-erp4", baseUrl: "https://texts.test/v1" };
const schema = {
  type: "object",
  additionalProperties: false,
  required: ["a"],
  properties: { a: { type: "string" } },
};
const request: TextRequest = {
  model: "gpt-6-luna",
  messages: [
    { role: "system", content: "SYSTEM-SECRET" },
    { role: "user", content: "USER-SECRET" },
  ],
  output: { kind: "JSON", name: "plan", schema },
  max_output_tokens: 2_000,
  reasoning_effort: "low",
};
const usage = {
  input_tokens: 1_500,
  input_tokens_details: { cached_tokens: 1_024 },
  output_tokens: 900,
  output_tokens_details: { reasoning_tokens: 600 },
  total_tokens: 2_400,
};
const message = (content: unknown[]) => ({ type: "message", role: "assistant", status: "completed", content });
const completed = (text: string) => ({
  id: "resp_1",
  object: "response",
  status: "completed",
  output: [{ type: "reasoning", id: "rs_1", summary: [] }, message([{ type: "output_text", text, annotations: [] }])],
  usage,
});

const seen: Request[] = [];
let answer: () => Response;
const json = (body: unknown, status = 200) => HttpResponse.json(body as never, { status });

const server = setupServer(
  http.post(`${account.baseUrl}/responses`, ({ request: sent }) => {
    seen.push(sent.clone());
    return answer();
  }),
);

let listening = false;
function provider(env: Record<string, string | undefined> = {}) {
  const built = createOpenAITextProvider(account, env);
  server.listen({ onUnhandledFrame: "error" });
  listening = true;
  return built;
}
const signal = () => new AbortController().signal;

beforeEach(() => {
  seen.length = 0;
  answer = () => json(completed('{"a":"x"}'));
});
afterEach(() => {
  if (listening) server.close();
  listening = false;
  vi.unstubAllEnvs();
});

test("one Responses request: json_schema strict, store false, the effort, no temperature or top_p unless set", async () => {
  const outcome = await provider().generate(request, signal());
  expect(outcome).toEqual({
    kind: "COMPLETED",
    text: '{"a":"x"}',
    usage: { input_tokens: 1_500, cached_input_tokens: 1_024, output_tokens: 900, reasoning_tokens: 600 },
  });
  expect(seen).toHaveLength(1);
  const body = await seen[0]?.json();
  expect(body).toEqual({
    model: "gpt-6-luna",
    input: [
      { role: "system", content: "SYSTEM-SECRET" },
      { role: "user", content: "USER-SECRET" },
    ],
    text: { format: { type: "json_schema", name: "plan", schema, strict: true } },
    max_output_tokens: 2_000,
    store: false,
    stream: false,
    reasoning: { effort: "low" },
  });
});

test("the knobs are sent as given: temperature and top_p with effort none; plain text format", async () => {
  await provider().generate(
    { ...request, output: { kind: "TEXT" }, reasoning_effort: "none", temperature: 0.2, top_p: 0.9 },
    signal(),
  );
  expect(await seen[0]?.json()).toMatchObject({
    text: { format: { type: "text" } },
    reasoning: { effort: "none" },
    temperature: 0.2,
    top_p: 0.9,
  });
});

test("OPENAI_* variables are not read; OPENAI_CUSTOM_HEADERS refuses construction", async () => {
  vi.stubEnv("OPENAI_API_KEY", "sk-from-env");
  vi.stubEnv("OPENAI_BASE_URL", "https://env.invalid/v1");
  vi.stubEnv("OPENAI_ORG_ID", "org-env");
  vi.stubEnv("OPENAI_PROJECT_ID", "proj-env");
  await provider().generate(request, signal());
  const sent = seen[0] as Request;
  expect(sent.url).toBe("https://texts.test/v1/responses");
  expect(sent.headers.get("authorization")).toBe("Bearer sk-test-erp4");
  expect(sent.headers.get("openai-organization")).toBeNull();
  expect(sent.headers.get("openai-project")).toBeNull();
  expect(() => createOpenAITextProvider(account, { [CUSTOM_HEADERS_VARIABLE]: "X-Leak: 1" })).toThrow(
    /OPENAI_CUSTOM_HEADERS is set/,
  );
});

describe("classification, one request each", () => {
  test.each([400, 401, 403, 404, 409, 422, 429])("HTTP %i is a refusal", async (status) => {
    answer = () => json({ error: { message: "no" } }, status);
    expect(await provider().generate(request, signal())).toEqual({ kind: "REJECTED", status });
    expect(seen).toHaveLength(1);
  });

  test.each([
    [408, "SERVER"],
    [500, "SERVER"],
    [503, "SERVER"],
  ])("HTTP %i is unavailable", async (status, cause) => {
    answer = () => json({ error: { message: "busy" } }, status);
    expect(await provider().generate(request, signal())).toEqual({ kind: "UNAVAILABLE", cause, status });
    expect(seen).toHaveLength(1);
  });

  test("a network error is unavailable", async () => {
    answer = () => HttpResponse.error();
    expect(await provider().generate(request, signal())).toEqual({
      kind: "UNAVAILABLE",
      cause: "NETWORK",
      status: null,
    });
    expect(seen).toHaveLength(1);
  });

  test("an aborted request is unavailable (ABORTED)", async () => {
    const controller = new AbortController();
    answer = () => {
      controller.abort();
      return json(completed("{}"));
    };
    expect(await provider().generate(request, controller.signal)).toMatchObject({ kind: "UNAVAILABLE" });
  });

  test("incomplete, refusal and malformed responses are invalid output, with the usage when it parses", async () => {
    const cases: [unknown, string][] = [
      [{ ...completed("{"), status: "incomplete", incomplete_details: { reason: "max_output_tokens" } }, "INCOMPLETE"],
      [{ ...completed(""), output: [message([{ type: "refusal", refusal: "no" }])] }, "REFUSED"],
      [{ ...completed(""), output: [message([])] }, "MALFORMED"],
      [{ status: "completed", output: "nope", usage }, "MALFORMED"],
      [{ ...completed("{}"), status: "failed" }, "MALFORMED"],
    ];
    for (const [body, reason] of cases) {
      answer = () => json(body);
      expect(await provider().generate(request, signal()), reason).toMatchObject({
        kind: "INVALID",
        reason,
        usage: { input_tokens: 1_500 },
      });
      server.close();
      listening = false;
    }
  });

  test("a body that is not JSON is invalid output (MALFORMED) without usage", async () => {
    answer = () => new HttpResponse("<html>", { status: 200, headers: { "content-type": "application/json" } });
    expect(await provider().generate(request, signal())).toEqual({ kind: "INVALID", reason: "MALFORMED", usage: null });
  });
});
