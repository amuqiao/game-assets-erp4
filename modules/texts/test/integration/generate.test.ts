// texts.generate on a real engine with the fake provider (ADR-0019 §14): the provider check at root admission
// (`validate_only` too) and the frozen basis inherited by the child; the request's knobs checked at the child's
// admission against the frozen model (gpt-6-luna: temperature only with effort none); a successful result with its
// usage; a refusal and a manual retry that requests again; unusable output; a cancel aborting the request in flight.
import { AppError, runInContext } from "@erp4/platform";
import { createTestDatabase, type TestDatabase } from "@erp4/testkit";
import { applyJobsSchema, asClient, readJob, submit, waitForJob, waitUntil } from "@erp4/testkit/jobs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createTextsHarness, PROVIDER_LOG, type TextsHarness } from "./harness.ts";

let testDb: TestDatabase;
let h: TextsHarness;
let sql: pg.Pool;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await applyJobsSchema(testDb.url);
  h = createTextsHarness(testDb.url);
  await h.engine.launchWorker();
  sql = new pg.Pool({ connectionString: testDb.url, max: 2 });
});

afterAll(async () => {
  await sql?.end();
  await h?.close();
  await testDb?.drop();
});

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["title", "tags"],
  properties: {
    title: { type: "string" },
    tags: { type: "array", minItems: 2, maxItems: 3, items: { type: "string", enum: ["a", "b", "c"] } },
  },
};
const askJson = (user: string, extra: Record<string, unknown> = {}) => ({
  messages: [
    { role: "system", content: "answer as JSON" },
    { role: "user", content: user },
  ],
  output: { kind: "JSON", name: "answer", schema: SCHEMA },
  max_output_tokens: 1_000,
  ...extra,
});
const ask = async (params: Record<string, unknown>) =>
  (await submit(h.engine, h.database, "fixture.ask", { ask: params })).job.id;
const leaf = async (params: Record<string, unknown>) =>
  (await submit(h.engine, h.database, "texts.generate", params, { source: "DEV" })).job.id;
const wait = (id: string, until: Parameters<typeof waitForJob>[3]) => waitForJob(h.engine, h.database, id, until);
const sends = async (user: string) =>
  (await h.probe.events(PROVIDER_LOG)).filter((e) => e.kind === `send:${user}`).length;
const childOf = async (rootId: string) =>
  (await sql.query<{ id: string }>("SELECT id FROM jobs.jobs WHERE parent_job_id = $1", [rootId])).rows[0]?.id;

async function refused(work: () => Promise<unknown>): Promise<string> {
  try {
    await work();
  } catch (error) {
    if (error instanceof AppError) return error.code;
    throw error;
  }
  throw new Error("expected a refusal");
}

async function setProvider(provider: "FAKE" | "OPENAI", model: string) {
  return asClient(() =>
    h.database.transaction(async (tx) => {
      const current = await h.parts.useCases.readSettings(tx, "example");
      return h.parts.useCases.updateSettings(tx, "example", current.etag, { provider, default_model: model });
    }),
  );
}

describe("admission", () => {
  test("no provider set: TEXT_PROVIDER_NOT_SET at the root, validate_only too", async () => {
    expect(await refused(() => ask(askJson("first")))).toBe("TEXT_PROVIDER_NOT_SET");
    const validate = () =>
      runInContext({ request_id: "v", source: "CLI" }, () =>
        h.database.transaction((tx) =>
          h.engine.validate(tx, {
            game_id: "example",
            source: "CLI",
            request_id: "v",
            type: "fixture.ask",
            params: { ask: askJson("v") },
          }),
        ),
      );
    expect(await refused(validate)).toBe("TEXT_PROVIDER_NOT_SET");
    await setProvider("FAKE", "fake-schema");
    await validate();
  });

  test("the root freezes the provider and model; the child inherits them", async () => {
    const id = await ask(askJson("frozen"));
    await wait(id, "SUCCEEDED");
    expect((await readJob(h.engine, h.database, id)).basis).toMatchObject({
      text_provider: { provider: "FAKE", model: "fake-schema" },
    });
    const child = await readJob(h.engine, h.database, (await childOf(id)) as string);
    expect(child.basis).toMatchObject({ text_provider: { provider: "FAKE", model: "fake-schema" } });
  });

  test("knobs against the frozen model: gpt-6-luna refuses temperature unless effort is none", async () => {
    await setProvider("OPENAI", "gpt-6-luna");
    try {
      const bad = await ask(askJson("luna", { reasoning_effort: "low", temperature: 0.3 }));
      expect((await wait(bad, "FAILED")).failure).toMatchObject({ code: "TEXT_PARAM_UNSUPPORTED" });
      expect(await childOf(bad)).toBeUndefined();
      expect(await sends("luna")).toBe(0);
    } finally {
      await setProvider("FAKE", "fake-schema");
    }
    // The fake ignores every knob.
    const ok = await ask(askJson("fake knobs", { reasoning_effort: "low", temperature: 0.3 }));
    expect((await wait(ok, "SUCCEEDED")).result).toMatchObject({ outcome: "ok" });
  });
});

describe("execution", () => {
  test("success: the text, its parsed JSON, the frozen model and the usage", async () => {
    const id = await ask(askJson("hello", { model: "not-this-one" }));
    const done = await wait(id, "SUCCEEDED");
    const result = (done.result as { result: Record<string, unknown> }).result;
    expect(result).toMatchObject({ model: "fake-schema", finish: "COMPLETED" });
    expect(JSON.parse(result.text as string)).toEqual(result.output);
    expect(result.output).toMatchObject({ title: expect.stringMatching(/^title-/), tags: expect.any(Array) });
    expect(result.usage).toMatchObject({ input_tokens: expect.any(Number), output_tokens: expect.any(Number) });
    expect(await sends("hello")).toBe(1);
  });

  test("a refusal fails it (retryable); a manual retry requests again and succeeds", async () => {
    const user = "reject:once";
    const optional = await ask(askJson(user));
    expect((await wait(optional, "SUCCEEDED")).result).toMatchObject({ outcome: "FAILED:TEXT_PROVIDER_REJECTED" });
    const id = await leaf(askJson(user));
    expect((await wait(id, "FAILED")).failure).toMatchObject({ code: "TEXT_PROVIDER_REJECTED", retryable: true });
    const before = await sends(user);
    await h.probe.openGate(`accept:${user}`);
    await asClient(() => h.engine.retry(id));
    await wait(id, "SUCCEEDED");
    expect(await sends(user)).toBe(before + 1);
  });

  test("output cut short: TEXT_OUTPUT_INVALID with only the reason", async () => {
    const id = await leaf(askJson("cut:short"));
    expect((await wait(id, "FAILED")).failure).toMatchObject({
      code: "TEXT_OUTPUT_INVALID",
      detail: "INCOMPLETE",
      retryable: true,
    });
  });

  test("a cancel aborts the request in flight", async () => {
    const user = "hold:cancel";
    const id = await leaf(askJson(user));
    await waitUntil(async () => (await sends(user)) === 1, 20_000, "request sent");
    await asClient(() => h.engine.cancel(id));
    await wait(id, "CANCELED");
    await waitUntil(
      async () => (await h.probe.events(PROVIDER_LOG)).some((e) => e.kind === `aborted:${user}`),
      20_000,
      "request aborted",
    );
  });
});
