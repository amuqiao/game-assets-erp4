// The texts module on a real engine (PostgreSQL): `texts.generate` and a fixture orchestration that asks one text
// under its root as an optional child (`fixture.ask`). The fake provider is scripted by the user message: `reject:`
// refuses (429) until gate `accept:<message>` opens, `hold:` waits for its gate (or the abort), `cut:` is cut short;
// every request is recorded with the probe (requests in flight and aborted ones too).
import { createJobEngine, defineJob, JOBS_ERRORS, type JobEngine, ORCHESTRATION_QUEUE } from "@erp4/jobs";
import {
  createDatabase,
  createErrorRegistry,
  createLogger,
  createS3Storage,
  type Database,
  PLATFORM_ERRORS,
  type S3Storage,
} from "@erp4/platform";
import { createProbe, createTestClock, type Probe, recordingAudit, testStorageOptions } from "@erp4/testkit/jobs";
import pg from "pg";
import { z } from "zod";
import { TEXTS_ERRORS } from "../../contract/errors.ts";
import type { TextOutcome, TextRequest } from "../../module.ts";
import { textsParts } from "../../module.ts";

/** Where provider requests are recorded (`fixture.events` needs a uuid). */
export const PROVIDER_LOG = "00000000-0000-4000-8000-000000000001";

const poll = () => new Promise((resolve) => setTimeout(resolve, 25));

const AskParams = z.strictObject({ ask: z.record(z.string(), z.unknown()) });
const AskResult = z.strictObject({ outcome: z.string(), result: z.unknown() });

export interface TextsHarness {
  readonly database: Database;
  readonly engine: JobEngine;
  readonly probe: Probe;
  readonly parts: ReturnType<typeof textsParts>;
  close(): Promise<void>;
}

export function createTextsHarness(databaseUrl: string): TextsHarness {
  const database = createDatabase({ url: databaseUrl, poolMax: 20, logger: createLogger({ level: "fatal" }) });
  const storage: S3Storage = createS3Storage(testStorageOptions());
  const probe = createProbe(databaseUrl);
  const gatePool = new pg.Pool({ connectionString: databaseUrl, max: 2 });
  const gateOpen = async (name: string) =>
    (await gatePool.query("SELECT 1 FROM fixture.gates WHERE name = $1", [name])).rowCount === 1;
  const clock = createTestClock();
  const logger = createLogger({ level: "error" });
  const audit = recordingAudit();
  const engine = createJobEngine({
    database,
    databaseUrl,
    logger,
    audit,
    storage,
    applicationName: "erp4-test",
    queuePollingMs: 50,
    computeThreads: 1,
    now: clock.now,
  });
  const script = async (request: TextRequest, made: () => TextOutcome, signal: AbortSignal): Promise<TextOutcome> => {
    const user = request.messages.find((m) => m.role === "user")?.content ?? "";
    await probe.record(PROVIDER_LOG, 0, `send:${user}`);
    if (user.startsWith("reject:") && !(await gateOpen(`accept:${user}`))) return { kind: "REJECTED", status: 429 };
    if (user.startsWith("cut:")) return { kind: "INVALID", reason: "INCOMPLETE", usage: null };
    if (user.startsWith("hold:"))
      for (;;) {
        if (signal.aborted) {
          await probe.record(PROVIDER_LOG, 0, `aborted:${user}`);
          return { kind: "UNAVAILABLE", cause: "ABORTED", status: null };
        }
        if (await gateOpen(`release:${user}`)) break;
        await poll();
      }
    return made();
  };
  const parts = textsParts({
    // An account that is never reached: OPENAI only needs to count as configured so a luna setting can be frozen; the
    // requests that would reach it are refused at admission.
    openai: { apiKey: "sk-test-erp4", baseUrl: "https://texts.invalid/v1" },
    now: clock.now,
    fake: { script },
    registry: { game: (id) => (id === "example" ? ({ id } as never) : undefined) },
    database,
    audit,
    logger,
  });
  const ask = defineJob({
    type: "fixture.ask",
    title: "夹具：问一次文本模型",
    description: "Asks one text under this root as an optional child.",
    visibility: "PUBLIC",
    kind: "PLAIN",
    execution: "ORCHESTRATED",
    queue: ORCHESTRATION_QUEUE.name,
    childTypes: ["texts.generate"],
    params: AskParams,
    result: AskResult,
    errors: ["TEXT_PARAM_UNSUPPORTED"],
    async run(ctx, params) {
      await ctx.submitChild("ask", "texts.generate", params.ask, { required: false });
      const child = (await ctx.awaitChildren(["ask"])).children.ask;
      if (child === undefined) throw new Error("no outcome");
      return child.state === "SUCCEEDED"
        ? { outcome: "ok", result: child.result }
        : { outcome: `${child.state}:${child.code}`, result: null };
    },
  });
  engine.register({ types: [...parts.jobs.types, ask], queues: [...parts.jobs.queues, ORCHESTRATION_QUEUE] });
  engine.freeze(createErrorRegistry([...PLATFORM_ERRORS, ...JOBS_ERRORS, ...TEXTS_ERRORS]));
  return {
    database,
    engine,
    probe,
    parts,
    async close() {
      await engine.shutdown();
      await probe.close();
      await gatePool.end();
      storage.close();
      await database.close();
    },
  };
}
