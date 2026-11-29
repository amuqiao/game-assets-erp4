// The platform leaf's engine contract (ADR-0014 §4, for images.generate's buy-once ledger, ADR-0019 §3): the attempt's
// frozen deadline, `guard(tx)` confirming in the caller's transaction that the attempt is still alive, and
// `recordCost(tx, …)` charging a named attempt once per key, in the caller's transaction.
import { type AnyJobType, defineJob, type LeafContext } from "@erp4/jobs";
import { AppError, type Tx } from "@erp4/platform";
import { createTestDatabase, type TestDatabase } from "@erp4/testkit";
import {
  applyJobsSchema,
  asClient,
  createFixtureEngine,
  type EngineParts,
  FIXTURE_QUEUES,
  submit,
  waitForJob,
  waitUntil,
} from "@erp4/testkit/jobs";
import { afterAll, beforeAll, expect, test } from "vitest";
import { z } from "zod";

let testDb: TestDatabase;
let parts: EngineParts;

const leaf = { visibility: "PUBLIC", kind: "PLAIN", execution: "LEAF", queue: FIXTURE_QUEUES.leaves.name } as const;
const Done = z.strictObject({ done: z.boolean() });
const transaction = <T>(work: (tx: Tx) => Promise<T>) => parts.database.transaction(work);
const record = (ctx: LeafContext<unknown>, kind: string) => parts.probe.record(ctx.job_id, ctx.attempt, kind);

/** Charges `micros` USD under `key` to attempt `attempt` of this Job (twice when `twice`), optionally rolled back. */
async function charge(
  ctx: LeafContext<unknown>,
  attempt: number,
  key: string,
  micros: number,
  options: { twice?: boolean; rollback?: boolean } = {},
): Promise<void> {
  const once = (tx: Tx) =>
    ctx.recordCost(tx, { job_id: ctx.job_id, attempt, key, cost: { status: "CONFIRMED", micros: { USD: micros } } });
  try {
    await transaction(async (tx) => {
      await once(tx);
      if (options.twice === true) await once(tx);
      if (options.rollback === true) throw new Error("rolled back on purpose");
    });
  } catch (error) {
    if (options.rollback !== true) throw error;
  }
  if (options.twice === true) await transaction((tx) => once(tx));
}

function types(): AnyJobType[] {
  const timed = defineJob({
    ...leaf,
    type: "fixture.platform_deadline",
    title: "夹具：截止时刻",
    description: "Records the deadline it sees.",
    timeout_ms: 60_000,
    params: z.strictObject({}),
    result: Done,
    errors: [],
    async execute(ctx) {
      await record(ctx, `deadline:${ctx.deadline_ms}`);
      return { done: true };
    },
  });
  const untimed = defineJob({
    ...leaf,
    type: "fixture.platform_no_deadline",
    title: "夹具：无截止时刻",
    description: "Records the deadline it sees (none).",
    params: z.strictObject({}),
    result: Done,
    errors: [],
    async execute(ctx) {
      await record(ctx, `deadline:${ctx.deadline_ms}`);
      return { done: true };
    },
  });
  // Ignores cancellation like a paid send does (ADR-0019 §3): waits for its gate, then asks `guard` before going on.
  const guarded = defineJob({
    ...leaf,
    type: "fixture.platform_guard",
    title: "夹具：确认尝试存活",
    description: "Waits for a gate without observing cancel, then guards before its side effect.",
    params: z.strictObject({ gate: z.string() }),
    result: Done,
    errors: [],
    async execute(ctx, params) {
      await record(ctx, "started");
      await parts.probe.waitGate(params.gate, new AbortController().signal);
      try {
        await transaction((tx) => ctx.guard(tx));
      } catch (error) {
        await record(ctx, "guard:closed");
        throw error;
      }
      await record(ctx, "guard:alive");
      return { done: true };
    },
  });
  // Attempt 1 charges itself and fails (retryable); attempt 2 charges attempt 1 again under the same key (nothing
  // new), charges itself once under a key used twice, and loses a charge whose transaction rolled back.
  const charging = defineJob({
    ...leaf,
    type: "fixture.platform_cost",
    title: "夹具：按尝试记费",
    description: "Charges named attempts by key.",
    params: z.strictObject({}),
    result: Done,
    errors: ["FIXTURE_FLAKY"],
    async execute(ctx) {
      if (ctx.attempt === 1) {
        await charge(ctx, 1, "images:a:0", 52_000);
        throw new AppError("FIXTURE_FLAKY");
      }
      await charge(ctx, 1, "images:a:0", 52_000);
      await charge(ctx, 2, "images:a:1", 1_000, { twice: true });
      await charge(ctx, 2, "images:a:2", 7, { rollback: true });
      return { done: true };
    },
  });
  return [timed, untimed, guarded, charging];
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  await applyJobsSchema(testDb.url);
  parts = createFixtureEngine({ databaseUrl: testDb.url, types: (defaults) => [...defaults, ...types()] });
  await parts.engine.launchWorker();
});

afterAll(async () => {
  await parts.engine.shutdown();
  await parts.probe.close();
  await parts.database.close();
  await testDb.drop();
});

const run = (type: string, params: unknown) => submit(parts.engine, parts.database, type, params).then((a) => a.job.id);
const wait = (id: string, until: Parameters<typeof waitForJob>[3]) =>
  waitForJob(parts.engine, parts.database, id, until);
const attemptsOf = (id: string) => transaction((tx) => parts.engine.readAttempts(tx, id));
const kinds = async (id: string) => (await parts.probe.events(id)).map((e) => e.kind);

test("deadline_ms is the attempt's frozen deadline, null without a timeout", async () => {
  const timed = await run("fixture.platform_deadline", {});
  const untimed = await run("fixture.platform_no_deadline", {});
  await wait(timed, "SUCCEEDED");
  await wait(untimed, "SUCCEEDED");
  const [attempt] = await attemptsOf(timed);
  expect(attempt?.deadline).not.toBeNull();
  expect(await kinds(timed)).toEqual([`deadline:${attempt?.deadline?.getTime()}`]);
  expect(await kinds(untimed)).toEqual(["deadline:null"]);
});

test("guard passes while the attempt is alive", async () => {
  const id = await run("fixture.platform_guard", { gate: "alive" });
  await parts.probe.openGate("alive");
  await wait(id, "SUCCEEDED");
  expect(await kinds(id)).toEqual(["started", "guard:alive"]);
});

test("guard stops a leaf whose Job was canceled meanwhile: the side effect never happens, the Job stays canceled", async () => {
  const id = await run("fixture.platform_guard", { gate: "canceled" });
  await waitUntil(async () => (await kinds(id)).includes("started"), 15_000, "the leaf started");
  await asClient(() => parts.engine.cancel(id));
  await parts.probe.openGate("canceled");
  await waitUntil(async () => (await kinds(id)).includes("guard:closed"), 15_000, "the guard refused");
  expect(await kinds(id)).toEqual(["started", "guard:closed"]);
  expect((await wait(id, "CANCELED")).state).toBe("CANCELED");
  await waitUntil(async () => (await attemptsOf(id))[0]?.state === "CANCELED", 15_000, "the attempt closed");
});

test("recordCost charges the named attempt once per key, inside the caller's transaction", async () => {
  const id = await run("fixture.platform_cost", {});
  await wait(id, "FAILED");
  await asClient(() => parts.engine.retry(id));
  const job = await wait(id, "SUCCEEDED");
  expect(await attemptsOf(id)).toMatchObject([
    { attempt: 1, cost: { status: "CONFIRMED", micros: { USD: 52_000 } } },
    { attempt: 2, cost: { status: "CONFIRMED", micros: { USD: 1_000 } } },
  ]);
  expect(job.cost).toEqual({ status: "CONFIRMED", micros: { USD: 53_000 } });
});
