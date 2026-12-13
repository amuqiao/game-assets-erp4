// The audio module on a real engine (PostgreSQL + MinIO): `audio.generate`, a fixture orchestration that buys under
// one root (`fixture.buy`: sequential or all at once) and a fixture leaf that binds evidence as its input and waits
// (`fixture.hold`). The fake provider is scripted by prompt prefix, every provider call is recorded, and failpoints
// pause a send at a crash window when the test arms them for this process's boot id. Used in this process and by
// `worker-process.ts` (crash tests).
import { randomUUID } from "node:crypto";
import {
  createJobEngine,
  DEFAULT_QUEUE,
  defineJob,
  JOBS_ERRORS,
  type JobEngine,
  ORCHESTRATION_QUEUE,
} from "@erp4/jobs";
import {
  createDatabase,
  createErrorRegistry,
  createLogger,
  createS3Storage,
  type Database,
  PLATFORM_ERRORS,
  type S3Storage,
  type S3StorageOptions,
} from "@erp4/platform";
import { createProbe, createTestClock, type Probe, recordingAudit, type TestClock } from "@erp4/testkit/jobs";
import pg from "pg";
import { z } from "zod";
import { AUDIO_ERRORS } from "../../contract/errors.ts";
import {
  type AudioSends,
  audioParts,
  createAudioSends,
  createFakeProvider,
  type Failpoint,
  type FakeAction,
} from "../../module.ts";

/** Where provider calls are recorded (`fixture.events` needs a uuid). */
export const PROVIDER_LOG = "00000000-0000-4000-8000-000000000000";
/** What a paid stand-in charges per clip. */
export const PAID = { status: "CONFIRMED", micros: { USD: 40_000 } } as const;

/**
 * `EVIDENCE_EXPIRED` is the images module's code, shared by audio evidence (one code, one status); a stand-in registers
 * it here so this test needs no images package.
 */
export const EVIDENCE_EXPIRED = {
  code: "EVIDENCE_EXPIRED",
  status: 410,
  title: "证据已过期清理",
  retryable: false,
} as const;

const poll = () => new Promise((resolve) => setTimeout(resolve, 25));

/** Which of the named gates are open (`fixture.gates`). */
type Gates = (names: readonly string[]) => Promise<Set<string>>;

function gatesOf(pool: pg.Pool): Gates {
  return async (names) => {
    const { rows } = await pool.query<{ name: string }>("SELECT name FROM fixture.gates WHERE name = ANY($1)", [
      [...names],
    ]);
    return new Set(rows.map((r) => r.name));
  };
}

/**
 * Prompt prefixes: `paid:` charges PAID; `hold:` waits for gate `release:<prompt>` (a paid clip) or `unknown:<prompt>`
 * (an unknown outcome); `reject:` refuses; `reject-once:` refuses the first call only; `unknown:` is an unknown outcome;
 * `no-audio:` is a response without audio (charged PAID). Anything else is a free clip.
 */
function script(probe: Probe, gates: Gates) {
  return async (request: { prompt: string }): Promise<FakeAction | undefined> => {
    const prompt = request.prompt;
    await probe.record(PROVIDER_LOG, 0, `provider:${prompt}`);
    if (prompt.startsWith("hold:"))
      for (;;) {
        const open = await gates([`release:${prompt}`, `unknown:${prompt}`]);
        if (open.has(`unknown:${prompt}`)) return { kind: "UNKNOWN", cause: "TIMEOUT" };
        if (open.has(`release:${prompt}`)) return { kind: "AUDIO", cost: PAID };
        await poll();
      }
    if (prompt.startsWith("paid:")) return { kind: "AUDIO", cost: PAID };
    if (prompt.startsWith("reject:")) return { kind: "REJECT", status: 400 };
    if (prompt.startsWith("reject-once:")) {
      const calls = (await probe.events(PROVIDER_LOG)).filter((e) => e.kind === `provider:${prompt}`).length;
      return calls === 1 ? { kind: "REJECT", status: 429 } : { kind: "AUDIO" };
    }
    if (prompt.startsWith("unknown:")) return { kind: "UNKNOWN", cause: "SERVER" };
    if (prompt.startsWith("no-audio:")) return { kind: "NO_AUDIO", cost: PAID };
    return undefined;
  };
}

/** Pauses at `point` while gate `arm:<point>:<boot>` is open, until gate `go:<point>:<job>` opens. */
function failpoints(probe: Probe, gates: Gates, bootId: string) {
  return async (point: Failpoint, jobId: string) => {
    if (!(await gates([`arm:${point}:${bootId}`])).has(`arm:${point}:${bootId}`)) return;
    await probe.record(jobId, 0, `at:${point}`);
    await probe.waitGate(`go:${point}:${jobId}`, new AbortController().signal);
  };
}

const BuyParams = z.strictObject({
  prompts: z.array(z.string()).min(1),
  sequential: z.boolean(),
  kind: z.enum(["SFX", "MUSIC"]).default("SFX"),
  duration_ms: z.int().default(500),
});
const BuyResult = z.strictObject({ outcomes: z.array(z.string()) });

export interface AudioHarnessOptions {
  /** Days evidence is kept; 7 by default (the module itself keeps it for ever when unset), null for ever. */
  readonly evidenceRetentionDays?: number | null;
  readonly databaseUrl: string;
  readonly storage: S3StorageOptions;
  readonly bootId?: string;
  readonly executorId?: string;
}

export interface AudioHarness {
  readonly database: Database;
  readonly storage: S3Storage;
  readonly engine: JobEngine;
  readonly probe: Probe;
  readonly clock: TestClock;
  readonly sends: AudioSends;
  readonly bootId: string;
  readonly parts: ReturnType<typeof audioParts>;
  /** The same wiring under another retention setting (the module setting changed after rows were written). */
  partsWith(evidenceRetentionDays: number | null): ReturnType<typeof audioParts>;
  close(): Promise<void>;
}

export function createAudioHarness(options: AudioHarnessOptions): AudioHarness {
  const database = createDatabase({ url: options.databaseUrl, poolMax: 20, logger: createLogger({ level: "fatal" }) });
  const storage = createS3Storage(options.storage);
  const probe = createProbe(options.databaseUrl);
  const gatePool = new pg.Pool({ connectionString: options.databaseUrl, max: 2 });
  const gates = gatesOf(gatePool);
  const clock = createTestClock();
  const bootId = options.bootId ?? randomUUID();
  const sends = createAudioSends({ bootId, delay: () => new Promise(() => undefined) });
  const logger = createLogger({ level: "error" });
  const audit = recordingAudit();
  const engine = createJobEngine({
    database,
    databaseUrl: options.databaseUrl,
    logger,
    audit,
    storage,
    applicationName: "erp4-test",
    queuePollingMs: 50,
    computeThreads: 1,
    clock,
    ...(options.executorId === undefined ? {} : { executorId: options.executorId }),
  });
  const standIn = createFakeProvider({ script: script(probe, gates) });
  const partsOptions: Omit<Parameters<typeof audioParts>[0], "evidenceRetentionDays"> = {
    gemini: null,
    sends,
    now: clock.now,
    // The same scripted fake also stands in for Gemini (a paid provider without an account), so a game can pick its
    // models for a kind and admission checks run against real model limits.
    providers: { FAKE: standIn, GEMINI: standIn },
    failpoint: failpoints(probe, gates, bootId),
    delay: async () => undefined,
    registry: { game: (id) => (id === "example" ? ({ id } as never) : undefined) },
    database,
    storage,
    audit,
    logger,
    jobs: engine,
  };
  const partsWith = (evidenceRetentionDays: number | null) => audioParts({ ...partsOptions, evidenceRetentionDays });
  const parts = partsWith(options.evidenceRetentionDays === undefined ? 7 : options.evidenceRetentionDays);
  const buy = defineJob({
    type: "fixture.buy",
    title: "夹具：买音频",
    description: "Buys one clip per prompt under this root, one after another or all at once.",
    visibility: "PUBLIC",
    kind: "PLAIN",
    execution: "ORCHESTRATED",
    queue: ORCHESTRATION_QUEUE.name,
    childTypes: ["audio.generate"],
    params: BuyParams,
    result: BuyResult,
    errors: [],
    async run(ctx, params) {
      const keys = params.prompts.map((_, i) => `clip${i}`);
      const submit = (i: number) =>
        ctx.submitChild(
          keys[i] as string,
          "audio.generate",
          { kind: params.kind, prompt: params.prompts[i] as string, duration_ms: params.duration_ms },
          { required: false },
        );
      const outcomes: string[] = [];
      const describe = (o: { state: string; code?: string; result?: unknown }) =>
        o.state === "SUCCEEDED" ? "ok" : `${o.state}:${o.code}`;
      if (params.sequential) {
        for (let i = 0; i < keys.length; i++) {
          await submit(i);
          const done = await ctx.awaitChildren([keys[i] as string]);
          outcomes.push(describe(done.children[keys[i] as string] as never));
        }
      } else {
        for (let i = 0; i < keys.length; i++) await submit(i);
        const done = await ctx.awaitChildren(keys);
        for (const key of keys) outcomes.push(describe(done.children[key] as never));
      }
      return { outcomes };
    },
  });
  const hold = defineJob({
    type: "fixture.hold",
    title: "夹具：持有证据",
    description: "Binds evidence as its input and waits for its gate.",
    visibility: "PUBLIC",
    kind: "PLAIN",
    execution: "LEAF",
    queue: DEFAULT_QUEUE.name,
    params: z.strictObject({ gate: z.string() }),
    result: z.strictObject({ done: z.boolean() }),
    errors: [],
    async execute(_ctx, params) {
      await probe.waitGate(params.gate, new AbortController().signal);
      return { done: true };
    },
  });
  engine.register({
    types: [...parts.jobs.types, buy, hold],
    queues: [...parts.jobs.queues, ORCHESTRATION_QUEUE, DEFAULT_QUEUE],
  });
  engine.freeze(createErrorRegistry([...PLATFORM_ERRORS, ...JOBS_ERRORS, ...AUDIO_ERRORS, EVIDENCE_EXPIRED]));
  return {
    database,
    storage,
    engine,
    probe,
    clock,
    sends,
    bootId,
    parts,
    partsWith,
    async close() {
      await engine.shutdown();
      await probe.close();
      await gatePool.end();
      storage.close();
      await database.close();
    },
  };
}
