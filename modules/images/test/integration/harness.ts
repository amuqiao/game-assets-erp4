// The images module on a real engine (PostgreSQL + MinIO): `images.generate`, a fixture orchestration that buys under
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
import { IMAGES_ERRORS } from "../../contract/errors.ts";
import { IMAGE_REFERENCES_BASIS_KEY } from "../../contract/index.ts";
import {
  createFakeMatcher,
  createFakeProvider,
  createImageSends,
  type Failpoint,
  type FakeAction,
  type ImageMatcher,
  type ImageSends,
  imagesParts,
} from "../../module.ts";

/** Where provider calls are recorded (`fixture.events` needs a uuid). */
export const PROVIDER_LOG = "00000000-0000-4000-8000-000000000000";
/** What a paid stand-in charges per image. */
export const PAID = { status: "CONFIRMED", micros: { USD: 52_000 } } as const;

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
 * Prompt prefixes: `paid:` charges PAID; `hold:` waits for gate `release:<prompt>` (a paid image) or
 * `unknown:<prompt>` (an unknown outcome); `reject:` refuses; `reject-once:` refuses the first call only; `unknown:`
 * is an unknown outcome; `corrupt:` / `wrong-size:` / `no-image:` are bad images (charged PAID). Anything else is a
 * free image.
 */
function script(probe: Probe, gates: Gates) {
  return async (request: { prompt: string }): Promise<FakeAction | undefined> => {
    const prompt = request.prompt;
    await probe.record(PROVIDER_LOG, 0, `provider:${prompt}`);
    if (prompt.startsWith("hold:"))
      for (;;) {
        const open = await gates([`release:${prompt}`, `unknown:${prompt}`]);
        if (open.has(`unknown:${prompt}`)) return { kind: "UNKNOWN", cause: "TIMEOUT" };
        if (open.has(`release:${prompt}`)) return { kind: "IMAGE", cost: PAID };
        await poll();
      }
    if (prompt.startsWith("paid:")) return { kind: "IMAGE", cost: PAID };
    if (prompt.startsWith("reject:")) return { kind: "REJECT", status: 400 };
    if (prompt.startsWith("reject-once:")) {
      const calls = (await probe.events(PROVIDER_LOG)).filter((e) => e.kind === `provider:${prompt}`).length;
      return calls === 1 ? { kind: "REJECT", status: 429 } : { kind: "IMAGE" };
    }
    if (prompt.startsWith("unknown:")) return { kind: "UNKNOWN", cause: "SERVER" };
    if (prompt.startsWith("corrupt:")) return { kind: "NOT_PNG", cost: PAID };
    if (prompt.startsWith("wrong-size:")) return { kind: "WRONG_SIZE", cost: PAID };
    if (prompt.startsWith("no-image:")) return { kind: "NO_IMAGE", cost: PAID };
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

const BuyParams = z.strictObject({ prompts: z.array(z.string()).min(1), sequential: z.boolean() });
const BuyResult = z.strictObject({ outcomes: z.array(z.string()) });

export interface ImagesHarnessOptions {
  /** Days evidence is kept; 7 by default (the module itself keeps it for ever when unset), null for ever. */
  readonly evidenceRetentionDays?: number | null;
  readonly databaseUrl: string;
  readonly storage: S3StorageOptions;
  readonly bootId?: string;
  readonly executorId?: string;
  /** The `images.match` matcher; a fake one by default. */
  readonly matcher?: ImageMatcher;
}

export interface ImagesHarness {
  readonly database: Database;
  readonly storage: S3Storage;
  readonly engine: JobEngine;
  readonly probe: Probe;
  readonly clock: TestClock;
  readonly sends: ImageSends;
  readonly bootId: string;
  readonly parts: ReturnType<typeof imagesParts>;
  /** The same wiring under another retention setting (the module setting changed after rows were written). */
  partsWith(evidenceRetentionDays: number | null): ReturnType<typeof imagesParts>;
  close(): Promise<void>;
}

export function createImagesHarness(options: ImagesHarnessOptions): ImagesHarness {
  const database = createDatabase({ url: options.databaseUrl, poolMax: 20, logger: createLogger({ level: "fatal" }) });
  const storage = createS3Storage(options.storage);
  const probe = createProbe(options.databaseUrl);
  const gatePool = new pg.Pool({ connectionString: options.databaseUrl, max: 2 });
  const gates = gatesOf(gatePool);
  const clock = createTestClock();
  const bootId = options.bootId ?? randomUUID();
  const sends = createImageSends({ bootId, delay: () => new Promise(() => undefined) });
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
  const partsOptions: Omit<Parameters<typeof imagesParts>[0], "evidenceRetentionDays"> = {
    openai: null,
    sends,
    matcher: options.matcher ?? createFakeMatcher(),
    now: clock.now,
    providers: { FAKE: createFakeProvider({ script: script(probe, gates) }) },
    failpoint: failpoints(probe, gates, bootId),
    delay: async () => undefined,
    registry: { game: (id) => (id === "example" ? ({ id } as never) : undefined) },
    database,
    storage,
    audit,
    logger,
    jobs: engine,
  };
  const partsWith = (evidenceRetentionDays: number | null) => imagesParts({ ...partsOptions, evidenceRetentionDays });
  const parts = partsWith(options.evidenceRetentionDays === undefined ? 7 : options.evidenceRetentionDays);
  const buy = defineJob({
    type: "fixture.buy",
    title: "夹具：买图",
    description: "Buys one image per prompt under this root, one after another or all at once.",
    visibility: "PUBLIC",
    kind: "PLAIN",
    execution: "ORCHESTRATED",
    queue: ORCHESTRATION_QUEUE.name,
    childTypes: ["images.generate"],
    params: BuyParams,
    result: BuyResult,
    errors: [],
    async run(ctx, params) {
      const keys = params.prompts.map((_, i) => `img${i}`);
      const submit = (i: number) =>
        ctx.submitChild(
          keys[i] as string,
          "images.generate",
          { prompt: params.prompts[i] as string, size: "1024x1024", quality: "low" },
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
  // A root that grants references through its basis as a production does (ADR-0042 §6) and buys one image after the
  // digests it is told to send (granted or not).
  const refer = defineJob({
    type: "fixture.refer",
    title: "夹具：带参考买图",
    description: "Grants references in its basis and buys one image sending the given digests.",
    visibility: "PUBLIC",
    kind: "PLAIN",
    execution: "ORCHESTRATED",
    queue: ORCHESTRATION_QUEUE.name,
    childTypes: ["images.generate"],
    params: z.strictObject({
      prompt: z.string(),
      granted: z.array(z.strictObject({ item_id: z.string(), sha256: z.string() })),
      send: z.array(z.string()),
    }),
    result: z.strictObject({ outcome: z.string(), evidence_id: z.string().nullable() }),
    errors: ["IMAGE_MODEL_UNSUPPORTED", "IMAGE_REFERENCE_NOT_GRANTED"],
    admit: async (_tx, request) => ({
      basis: request.params.granted.length === 0 ? {} : { [IMAGE_REFERENCES_BASIS_KEY]: request.params.granted },
    }),
    async run(ctx, params) {
      await ctx.submitChild(
        "img",
        "images.generate",
        {
          prompt: params.prompt,
          size: "1024x1024",
          quality: "low",
          references: params.send.map((sha256) => ({ sha256 })),
        },
        { required: false },
      );
      const child = (await ctx.awaitChildren(["img"])).children.img as {
        state: string;
        code?: string;
        result?: { evidence_id: string };
      };
      return child.state === "SUCCEEDED"
        ? { outcome: "ok", evidence_id: child.result?.evidence_id ?? null }
        : { outcome: `${child.state}:${child.code}`, evidence_id: null };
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
    types: [...parts.jobs.types, buy, hold, refer],
    queues: [...parts.jobs.queues, ORCHESTRATION_QUEUE, DEFAULT_QUEUE],
  });
  engine.freeze(createErrorRegistry([...PLATFORM_ERRORS, ...JOBS_ERRORS, ...IMAGES_ERRORS]));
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
