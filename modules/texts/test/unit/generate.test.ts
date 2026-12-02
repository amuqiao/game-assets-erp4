// The execution of texts.generate (ADR-0019 §10, §13) with a scripted adapter: the frozen model is used, the attempt
// is guarded first, the deadline gate refuses what would not fit one request, every outcome maps to its code (the
// detail never carries the model's text), JSON output is parsed, and the log keeps no message, schema or output text.
import { Writable } from "node:stream";
import { AppError, createLogger, type Tx } from "@erp4/platform";
import { describe, expect, test } from "vitest";
import { type GenerateDeps, generateText } from "../../application/generate.ts";
import type { TextOutcome, TextRequest } from "../../application/ports.ts";
import { createTextSends } from "../../application/sends.ts";
import { TEXT_PROVIDER_TIMEOUT_MS } from "../../contract/index.ts";

const NOW = new Date("2026-11-30T00:00:00Z");
const SECRET = "SECRET-PROMPT-TEXT";
const OUTPUT = '{"answer":"SECRET-MODEL-OUTPUT"}';
const params = {
  messages: [{ role: "user" as const, content: SECRET }],
  output: { kind: "JSON" as const, name: "plan", schema: { type: "object", description: "SECRET-SCHEMA" } },
  max_output_tokens: 1_000,
  model: "ignored-model",
};
const usage = { input_tokens: 5, cached_input_tokens: 0, output_tokens: 7, reasoning_tokens: 3 };

function setup(outcome: TextOutcome) {
  const lines: string[] = [];
  const sent: TextRequest[] = [];
  const order: string[] = [];
  const logger = createLogger({
    level: "info",
    destination: new Writable({
      write: (chunk, _e, done) => {
        lines.push(String(chunk));
        done();
      },
    }),
  });
  const deps: GenerateDeps = {
    database: { transaction: (work) => work({} as Tx) },
    provider: () => ({
      async generate(request) {
        order.push("send");
        sent.push(request);
        return outcome;
      },
    }),
    now: () => NOW,
    logger,
  };
  const ctx = (deadline: number | null = null) => ({
    job_id: "job-1",
    attempt: 1,
    basis: { text_provider: { provider: "FAKE", model: "fake-schema" } },
    deadline_ms: deadline,
    signal: new AbortController().signal,
    guard: async () => {
      order.push("guard");
    },
  });
  return { deps, ctx, lines, sent, order };
}

async function failure(work: Promise<unknown>): Promise<{ code: string; detail: string | undefined }> {
  try {
    await work;
  } catch (error) {
    if (error instanceof AppError) return { code: error.code, detail: error.detail };
    throw error;
  }
  throw new Error("expected a failure");
}

test("guards first, sends with the frozen model, parses the JSON output and returns the usage", async () => {
  const { deps, ctx, sent, order } = setup({ kind: "COMPLETED", text: OUTPUT, usage });
  expect(await generateText(deps, ctx(), params)).toEqual({
    text: OUTPUT,
    output: { answer: "SECRET-MODEL-OUTPUT" },
    model: "fake-schema",
    finish: "COMPLETED",
    usage,
  });
  expect(order).toEqual(["guard", "send"]);
  expect(sent[0]?.model).toBe("fake-schema");
});

test("free text has no parsed output", async () => {
  const { deps, ctx } = setup({ kind: "COMPLETED", text: "plain words", usage: null });
  expect(await generateText(deps, ctx(), { ...params, output: { kind: "TEXT" } })).toMatchObject({
    text: "plain words",
    output: null,
    usage: null,
  });
});

test("the deadline gate: less than one request's timeout plus the margin left → JOB_TIMEOUT before sending", async () => {
  const { deps, ctx, sent } = setup({ kind: "COMPLETED", text: OUTPUT, usage });
  const tight = NOW.getTime() + TEXT_PROVIDER_TIMEOUT_MS;
  expect(await failure(generateText(deps, ctx(tight), params))).toMatchObject({ code: "JOB_TIMEOUT" });
  expect(sent).toHaveLength(0);
  const roomy = NOW.getTime() + TEXT_PROVIDER_TIMEOUT_MS + 60_000;
  await generateText(deps, ctx(roomy), params);
  expect(sent).toHaveLength(1);
});

describe("outcomes map to codes; details carry no model text", () => {
  test.each<[TextOutcome, string, string]>([
    [{ kind: "REJECTED", status: 429 }, "TEXT_PROVIDER_REJECTED", "HTTP 429"],
    [{ kind: "UNAVAILABLE", cause: "SERVER", status: 503 }, "TEXT_PROVIDER_UNAVAILABLE", "SERVER 503"],
    [{ kind: "UNAVAILABLE", cause: "TIMEOUT", status: null }, "TEXT_PROVIDER_UNAVAILABLE", "TIMEOUT"],
    [{ kind: "INVALID", reason: "INCOMPLETE", usage }, "TEXT_OUTPUT_INVALID", "INCOMPLETE"],
    [{ kind: "INVALID", reason: "REFUSED", usage: null }, "TEXT_OUTPUT_INVALID", "REFUSED"],
    [{ kind: "COMPLETED", text: "SECRET-MODEL-OUTPUT not json", usage }, "TEXT_OUTPUT_INVALID", "NOT_JSON"],
  ])("%j → %s", async (outcome, code, detail) => {
    const { deps, ctx } = setup(outcome);
    expect(await failure(generateText(deps, ctx(), params))).toEqual({ code, detail });
  });
});

test("the log names the Job, model, outcome and usage, never the messages, schema or output", async () => {
  for (const outcome of [
    { kind: "COMPLETED", text: OUTPUT, usage },
    { kind: "COMPLETED", text: "SECRET-MODEL-OUTPUT", usage },
    { kind: "REJECTED", status: 400 },
  ] as TextOutcome[]) {
    const { deps, ctx, lines } = setup(outcome);
    await generateText(deps, ctx(), params).catch(() => undefined);
    const log = lines.join("");
    expect(log).toContain('"event":"texts.generated"');
    expect(log).toContain('"job_id":"job-1"');
    expect(log).toContain('"model":"fake-schema"');
    expect(log).not.toContain("SECRET");
  }
});

test("a stopping worker sends nothing new: TEXT_PROVIDER_UNAVAILABLE (retryable), no request leaves (ADR-0015 §8)", async () => {
  const { deps, ctx, sent } = setup({ kind: "UNAVAILABLE", cause: "TIMEOUT", status: null });
  const sends = createTextSends();
  await sends.stop(1);
  const refused = await failure(generateText({ ...deps, sends }, ctx(), params));
  expect(refused.code).toBe("TEXT_PROVIDER_UNAVAILABLE");
  expect(refused.detail).toMatch(/停机/);
  expect(sent).toEqual([]);
});

test("the request runs as an in-flight send, so a stop waits for it", async () => {
  const { deps, ctx } = setup({ kind: "COMPLETED", text: OUTPUT, usage });
  const sends = createTextSends();
  const seen: number[] = [];
  const watching: GenerateDeps = {
    ...deps,
    provider: () => ({
      async generate() {
        seen.push(sends.inFlight);
        return { kind: "COMPLETED" as const, text: OUTPUT, usage };
      },
    }),
    sends,
  };
  await generateText(watching, ctx(), params);
  expect(seen).toEqual([1]);
  expect(sends.inFlight).toBe(0);
});
