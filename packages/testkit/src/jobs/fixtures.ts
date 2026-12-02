// Fixture Job types (ADR-0037): engine behaviour exercised without any business module. Namespace `fixture`.

import { type AnyJobType, defineJob, defineQueue, type OrchestrationContext, type QueueDeclaration } from "@erp4/jobs";
import { AppError, currentContext, defineErrors } from "@erp4/platform";
import { defineComputeTask } from "@erp4/sdk";
import { z } from "zod";
import type { TestClock } from "./clock.ts";
import type { Probe } from "./probe.ts";

export const FIXTURE_ERRORS = defineErrors([
  { code: "FIXTURE_FLAKY", status: null, title: "夹具：偶发失败", retryable: true },
  { code: "FIXTURE_BROKEN", status: null, title: "夹具：确定失败", retryable: false },
  // The one code the platform registers a failure extension for (`problems[]`, ADR-0040 §1.5): borrowed by the
  // fixtures that fail with extension members, so the engine is tested against the real registration.
  { code: "ALBUM_EXPORT_REJECTED", status: null, title: "夹具：导出被拒", retryable: false },
]);

export const FIXTURE_QUEUES = {
  leaves: defineQueue({ name: "fixture.leaves", workerConcurrency: 16 }),
  orchestration: defineQueue({ name: "fixture.orchestration" }),
  partitioned: defineQueue({ name: "fixture.partitioned", partitionConcurrency: 1 }),
  /** A limited queue, for the dead-lock assembly check. */
  limited: defineQueue({ name: "fixture.limited", globalConcurrency: 2 }),
} as const satisfies Record<string, QueueDeclaration>;

export const SLOW_DOUBLE = defineComputeTask<{ ms: number; value: number }, { value: number }>({
  id: "fixture.slow_double",
  file: new URL("./compute-task.ts", import.meta.url).href,
  export: "slowDouble",
});

export const THROW_PLAIN = defineComputeTask<Record<string, never>, never>({
  id: "fixture.throw_plain",
  file: new URL("./compute-task.ts", import.meta.url).href,
  export: "throwPlain",
});

export const CRASH_THREAD = defineComputeTask<Record<string, never>, never>({
  id: "fixture.crash_thread",
  file: new URL("./compute-task.ts", import.meta.url).href,
  export: "crashThread",
});

/** How `fixture.fault` and `fixture.fault_run` go wrong (ADR-0014 §5, the failure classification). */
export const FAULT_KINDS = [
  "pg_disconnect",
  "fetch_failed",
  "s3_timeout",
  "piscina_crash",
  "plain",
  "zod",
  "type_error",
  "task_error",
  "bad_result",
] as const;

const Value = z.strictObject({ value: z.int() });
const leaf = { visibility: "PUBLIC", kind: "PLAIN", execution: "LEAF", queue: FIXTURE_QUEUES.leaves.name } as const;

export interface FixtureOptions {
  readonly probe: Probe;
  /** The engine's clock: fixtures move it past deadlines instead of sleeping. */
  readonly clock: TestClock;
  /** Overrides the code version of every fixture type (simulates changed game code). */
  readonly codeVersion?: string;
}

const ChildSpec = z.strictObject({
  key: z.string(),
  type: z.string(),
  params: z.record(z.string(), z.unknown()),
  required: z.boolean(),
});

/** Submits every child, then waits for all of them; returns each child's end state. */
async function runChildren(
  ctx: OrchestrationContext<unknown>,
  children: readonly z.output<typeof ChildSpec>[],
): Promise<Record<string, string>> {
  for (const child of children)
    await ctx.submitChild(child.key, child.type, child.params, { required: child.required });
  const { children: outcomes } = await ctx.awaitChildren(children.map((c) => c.key));
  return Object.fromEntries(Object.entries(outcomes).map(([key, outcome]) => [key, outcome.state]));
}

const FileSpec = z.strictObject({ name: z.string(), media_type: z.string(), text: z.string() });

const FilesParams = z.strictObject({
  files: z.array(FileSpec),
  /** Waits for this gate after writing, before returning (a crash window between writing and registering). */
  gate: z.string().optional(),
  /** Also returns a file it never wrote. */
  unwritten: z.boolean().default(false),
  /** Catches a refused name and goes on as if nothing happened. */
  swallow: z.boolean().default(false),
  /** Refused by the success transaction (`fixture.files_commit` only). */
  reject: z.boolean().default(false),
});

const Count = z.strictObject({ count: z.int() });

const Problems = z.array(z.record(z.string(), z.unknown()));

/** Throws ALBUM_EXPORT_REJECTED carrying `problems` under `member` (an unregistered member is a programming error). */
function rejection(params: { problems: z.output<typeof Problems>; member: string }): AppError {
  return new AppError("ALBUM_EXPORT_REJECTED", {
    detail: `${params.problems.length} 处`,
    extensions: { [params.member]: params.problems },
  });
}

export function fixtureTypes(options: FixtureOptions): AnyJobType[] {
  const { probe, clock } = options;
  const version = options.codeVersion === undefined ? {} : { codeVersion: options.codeVersion };

  const ok = defineJob({
    ...leaf,
    ...version,
    type: "fixture.ok",
    title: "夹具：成功",
    description: "Doubles a value; may record spending; registers `outputs` in order (default: one output).",
    params: z.strictObject({
      value: z.int(),
      cost_micros: z.int().min(1).optional(),
      outputs: z.array(z.string()).min(1).optional(),
    }),
    result: Value,
    errors: [],
    async execute(ctx, params) {
      await probe.record(ctx.job_id, ctx.attempt, "ok");
      // What audited writes made here would inherit (ADR-0021 §2).
      const context = currentContext();
      await probe.record(
        ctx.job_id,
        ctx.attempt,
        `context:${context?.request_id}:${context?.source}:${context?.job_id}`,
      );
      if (params.cost_micros !== undefined) await ctx.addCost({ USD: params.cost_micros });
      return { value: params.value * 2 };
    },
    async commit(_tx, success) {
      const refs = success.params.outputs ?? [`item-${success.job_id}`];
      return { result: success.result, outputs: refs.map((ref_id) => ({ ref_kind: "ITEM" as const, ref_id })) };
    },
  });

  const flaky = defineJob({
    ...leaf,
    ...version,
    type: "fixture.flaky",
    title: "夹具：前几次失败",
    description: "Fails `failures` times in a Job's life with `code`, then succeeds.",
    params: z.strictObject({
      failures: z.int().min(0),
      code: z.enum(["FIXTURE_FLAKY", "FIXTURE_BROKEN", "COST_UNKNOWN"]).default("FIXTURE_FLAKY"),
      value: z.int().default(1),
    }),
    result: Value,
    errors: ["FIXTURE_FLAKY", "FIXTURE_BROKEN", "COST_UNKNOWN"],
    retry: { max: 3, backoff_ms: 100, on: ["FIXTURE_FLAKY"] },
    async execute(ctx, params) {
      const before = await probe.count(ctx.job_id, "flaky");
      await probe.record(ctx.job_id, ctx.attempt, "flaky");
      if (before < params.failures) throw new AppError(params.code, { detail: `execution ${before + 1}` });
      return { value: params.value };
    },
  });

  const backoff = defineJob({
    ...leaf,
    ...version,
    type: "fixture.backoff",
    title: "夹具：长退避",
    description: "Always fails with a retried code; the backoff is long enough to cancel during it.",
    params: z.strictObject({}),
    result: Value,
    errors: ["FIXTURE_FLAKY"],
    retry: { max: 2, backoff_ms: 2_000, on: ["FIXTURE_FLAKY"] },
    async execute(ctx) {
      await probe.record(ctx.job_id, ctx.attempt, "backoff");
      throw new AppError("FIXTURE_FLAKY");
    },
  });

  const gate = defineJob({
    ...leaf,
    ...version,
    type: "fixture.gate",
    title: "夹具：等闸门",
    description: "Waits until the test opens the gate; observes cancel and deadline.",
    params: z.strictObject({ gate: z.string(), value: z.int().default(1) }),
    result: Value,
    errors: [],
    async execute(ctx, params) {
      await probe.record(ctx.job_id, ctx.attempt, "gate-start");
      await probe.waitGate(params.gate, ctx.signal);
      await probe.record(ctx.job_id, ctx.attempt, "gate-end");
      return { value: params.value };
    },
  });

  const gateTimeout = defineJob({
    ...gate,
    type: "fixture.gate_timeout",
    title: "夹具：等闸门（限时）",
    timeout_ms: 30_000,
  });

  /** `fixture.compute` 在 hold 门关闭时的计算时长：远长于任何测试等待，只会被打断。 */
  const HELD_COMPUTE_MS = 10 * 60_000;

  const compute = defineJob({
    ...leaf,
    ...version,
    type: "fixture.compute",
    title: "夹具：线程池计算",
    description:
      "Runs a slow task on the thread pool; with `hold`, computes until stopped while that gate is closed (same result).",
    params: z.strictObject({ ms: z.int().min(0), value: z.int(), hold: z.string().optional() }),
    result: Value,
    errors: [],
    async execute(ctx, params) {
      await probe.record(ctx.job_id, ctx.attempt, "compute-start");
      // 门未开时这次计算长到足以被测试打断（不靠真实时间赛跑）；门开后按 `ms` 算，结果不变。
      const held = params.hold !== undefined && !(await probe.isGateOpen(params.hold));
      const out = await ctx.compute(SLOW_DOUBLE, { ms: held ? HELD_COMPUTE_MS : params.ms, value: params.value });
      await probe.record(ctx.job_id, ctx.attempt, "compute-end");
      return out;
    },
  });

  const partitioned = defineJob({
    ...leaf,
    ...version,
    type: "fixture.partitioned",
    title: "夹具：分区队列",
    description: "Runs on a partitioned queue keyed by `key` (one at a time per key); `gate` holds it until opened.",
    queue: FIXTURE_QUEUES.partitioned.name,
    params: z.strictObject({ key: z.string(), value: z.int(), gate: z.string().optional() }),
    result: Value,
    errors: [],
    partitionKey: (params) => params.key,
    async execute(ctx, params) {
      await probe.record(ctx.job_id, ctx.attempt, `partition:${params.key}:${params.value}`);
      if (params.gate !== undefined) await probe.waitGate(params.gate, ctx.signal);
      return { value: params.value };
    },
  });

  // Automatic retry whose backoff outlives the deadline (the test moves the clock during the backoff; the backoff
  // itself is a real, short DBOS sleep); JOB_TIMEOUT listed on purpose (it must still never retry).
  const flakyDeadline = defineJob({
    ...flaky,
    type: "fixture.flaky_deadline",
    title: "夹具：退避越过截止",
    timeout_ms: 30_000,
    errors: [...flaky.errors, "JOB_TIMEOUT"],
    retry: { max: 3, backoff_ms: 300, on: ["FIXTURE_FLAKY", "JOB_TIMEOUT"] },
  });

  const commitRejects = defineJob({
    ...leaf,
    ...version,
    type: "fixture.commit_rejects",
    title: "夹具：成功写入被拒",
    description: "Executes fine; its success transaction refuses with a business error after writing an output.",
    params: z.strictObject({ value: z.int() }),
    result: Value,
    errors: ["FIXTURE_BROKEN"],
    async execute(_ctx, params) {
      return { value: params.value };
    },
    async commit() {
      throw new AppError("FIXTURE_BROKEN", { detail: "commit refused" });
    },
  });

  // The admission hook and the success hook (ADR-0014 §3–§4): the hook refuses on demand, binds `refs` (with a
  // duplicate, which binds once) and freezes `frozen`; the step returns a reference, the commit builds the final result
  // from it, the parameters and the basis.
  const hooked = defineJob({
    ...leaf,
    ...version,
    type: "fixture.hooked",
    title: "夹具：受理与成功钩子",
    description: "Its admission hook freezes and binds; its commit turns the step's reference into the result.",
    params: z.strictObject({
      value: z.int(),
      refs: z.array(z.string()).default([]),
      refuse: z.boolean().default(false),
    }),
    result: z.strictObject({ value: z.int(), frozen: z.string(), inherited: z.string().nullable(), ref: z.string() }),
    errors: ["FIXTURE_BROKEN"],
    async admit(_tx, request) {
      if (request.params.refuse) throw new AppError("FIXTURE_BROKEN", { detail: "hook refused" });
      return {
        basis: { frozen: `v${request.params.value}`, inherited: null },
        inputs: [...request.params.refs, ...request.params.refs.slice(0, 1)].map((ref_id) => ({
          role: "src",
          ref_kind: "ITEM" as const,
          ref_id,
        })),
      };
    },
    async execute(_ctx, params) {
      return { ref: `ref-${params.value}` };
    },
    async commit(_tx, success) {
      return {
        result: {
          value: success.params.value * 2,
          frozen: String(success.basis.frozen),
          inherited: success.basis.inherited === null ? null : String(success.basis.inherited),
          ref: success.result.ref,
        },
        outputs: [{ ref_kind: "ITEM", ref_id: success.result.ref }],
      };
    },
  });

  // A leaf writing temporary files (ADR-0014 §6). Each file's bytes end with the execution's number, so a re-run step
  // shows it replaced the object.
  const files = defineJob({
    ...leaf,
    ...version,
    files: true,
    type: "fixture.files",
    title: "夹具：写临时文件",
    description: "Writes the listed files, optionally waits for a gate, returns `{ count }` and the files.",
    params: FilesParams,
    result: Count,
    errors: [],
    async execute(ctx, params) {
      await probe.record(ctx.job_id, ctx.attempt, "files-start");
      const run = await probe.count(ctx.job_id, "files-start");
      const written = [];
      for (const file of params.files) {
        const bytes = new TextEncoder().encode(`${file.text}#${run}`);
        try {
          written.push(await ctx.writeFile(file.name, file.media_type, bytes));
        } catch (error) {
          if (!params.swallow) throw error;
        }
      }
      if (params.gate !== undefined) await probe.waitGate(params.gate, ctx.signal);
      const ghost = params.unwritten ? [{ name: "ghost.txt", media_type: "text/plain", size_bytes: 1 }] : [];
      return { value: { count: written.length }, files: [...written, ...ghost] };
    },
  });

  // The same with a success hook: it sees `value` only, registers an output, and refuses on demand.
  const filesCommit = defineJob<typeof FilesParams, typeof Count, z.output<typeof Count>>({
    ...files,
    type: "fixture.files_commit",
    title: "夹具：写临时文件（成功钩子）",
    errors: ["FIXTURE_BROKEN"],
    async commit(_tx, success) {
      if (success.params.reject) throw new AppError("FIXTURE_BROKEN", { detail: "commit refused" });
      return { result: success.result, outputs: [{ ref_kind: "ITEM", ref_id: `file-${success.job_id}` }] };
    },
  });

  // Fails with extension members (ADR-0014 §5) from a leaf step.
  const rejected = defineJob({
    ...leaf,
    ...version,
    type: "fixture.rejected",
    title: "夹具：带问题列表失败",
    description: "Throws ALBUM_EXPORT_REJECTED with `problems` (or another member) from its leaf step.",
    params: z.strictObject({ problems: Problems, member: z.string().default("problems") }),
    result: Value,
    errors: ["ALBUM_EXPORT_REJECTED"],
    async execute(_ctx, params) {
      throw rejection(params);
    },
  });

  // An object action (ADR-0014 §2): admitted only with the object-action flag; its hook refuses on demand.
  const objectAction = defineJob({
    ...leaf,
    ...version,
    kind: "OBJECT_ACTION",
    type: "fixture.object_action",
    title: "夹具：对象动作",
    description: "Acts on `object_id`; its admission hook freezes the object id and refuses on demand.",
    params: z.strictObject({ object_id: z.string(), value: z.int(), refuse: z.boolean().default(false) }),
    result: Value,
    errors: ["FIXTURE_BROKEN"],
    async admit(_tx, request) {
      if (request.params.refuse) throw new AppError("FIXTURE_BROKEN", { detail: "hook refused" });
      return { basis: { object_id: request.params.object_id } };
    },
    async execute(_ctx, params) {
      return { value: params.value };
    },
  });

  // Goes wrong the way `kind` says: infrastructure faults come as the libraries raise them (plain Error, TypeError with
  // a cause, TimeoutError, a dead thread), programming errors as plain code raises them.
  const fault = defineJob({
    ...leaf,
    ...version,
    type: "fixture.fault",
    title: "夹具：各种故障",
    description: "Fails with the error `kind` names.",
    params: z.strictObject({ kind: z.enum(FAULT_KINDS) }),
    result: Value,
    errors: ["INTERNAL_ERROR"],
    retry: { max: 1, backoff_ms: 100, on: ["INTERNAL_ERROR"] },
    async execute(ctx, params) {
      await probe.record(ctx.job_id, ctx.attempt, `fault:${params.kind}`);
      switch (params.kind) {
        case "pg_disconnect":
          throw new Error("Connection terminated unexpectedly");
        case "fetch_failed":
          throw new TypeError("fetch failed", {
            cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }),
          });
        case "s3_timeout":
          throw Object.assign(new Error("Request timed out"), { name: "TimeoutError" });
        case "piscina_crash":
          return ctx.compute(CRASH_THREAD, {});
        case "plain":
          throw new Error("solver diverged");
        case "zod":
          return Value.parse({ value: "x" });
        case "type_error":
          return (null as unknown as { value: number }).value as never;
        case "task_error":
          return ctx.compute(THROW_PLAIN, {});
        case "bad_result":
          return { value: "x" } as unknown as { value: number };
      }
    },
  });

  // The other three result boundaries: a success hook returning a wrong result, a file-writing leaf's value, and an
  // orchestration's result; `fixture.fault_run` also throws from its body or from a step.
  const faultCommit = defineJob({
    ...leaf,
    ...version,
    type: "fixture.fault_commit",
    title: "夹具：成功钩子返回错结果",
    description: "Its commit returns a result that does not match the schema.",
    params: z.strictObject({}),
    result: Value,
    errors: [],
    async execute() {
      return { value: 1 };
    },
    async commit() {
      return { result: { value: "x" } as unknown as { value: number } };
    },
  });

  const faultFiles = defineJob({
    ...leaf,
    ...version,
    files: true,
    type: "fixture.fault_files",
    title: "夹具：写文件类型返回错值",
    description: "Returns a value that does not match the schema next to its files.",
    params: z.strictObject({}),
    result: Count,
    errors: [],
    async execute() {
      return { value: { count: "x" } as unknown as { count: number }, files: [] };
    },
  });

  const leafTypes = [
    ok,
    fault,
    faultCommit,
    faultFiles,
    flaky,
    backoff,
    gate,
    gateTimeout,
    compute,
    partitioned,
    flakyDeadline,
    commitRejects,
    hooked,
    files,
    filesCommit,
    rejected,
    objectAction,
  ];
  const orchestration = {
    visibility: "PUBLIC",
    execution: "ORCHESTRATED",
    queue: FIXTURE_QUEUES.orchestration.name,
    childTypes: leafTypes.map((t) => t.type),
  } as const;

  const parent = defineJob({
    ...orchestration,
    ...version,
    type: "fixture.parent",
    title: "夹具：父任务",
    description: "Submits the listed children and waits for all of them.",
    kind: "COMPOSITE",
    params: z.strictObject({ children: z.array(ChildSpec).min(1) }),
    result: z.strictObject({ outcomes: z.record(z.string(), z.string()) }),
    errors: [],
    async run(ctx, params) {
      await ctx.step("begin", async () => probe.record(ctx.job_id, ctx.attempt, "parent-begin"));
      return { outcomes: await runChildren(ctx, params.children) };
    },
  });

  const batch = defineJob({
    ...orchestration,
    ...version,
    type: "fixture.batch",
    title: "夹具：批量",
    description: "One optional child per entry; fails when any entry failed, without canceling the others.",
    kind: "BATCH",
    params: z.strictObject({ entries: z.array(z.strictObject({ failures: z.int().min(0) })).min(1) }),
    result: z.strictObject({ outcomes: z.record(z.string(), z.string()) }),
    errors: [],
    async run(ctx, params) {
      const outcomes = await runChildren(
        ctx,
        params.entries.map((entry, index) => ({
          key: `entry:${index}`,
          type: "fixture.flaky",
          params: { failures: entry.failures, code: "FIXTURE_FLAKY", value: index },
          required: false,
        })),
      );
      const failed = Object.entries(outcomes).filter(([, state]) => state !== "SUCCEEDED");
      if (failed.length > 0) throw new AppError("JOB_CHILD_FAILED", { detail: failed.map(([key]) => key).join(",") });
      return { outcomes };
    },
  });

  // Submits `first`, waits for `gate`, submits `second` (all on one partition), then waits for both: the queue order of
  // children of orchestrations that started at different times (ADR-0015 §3).
  const staged = defineJob({
    ...orchestration,
    ...version,
    type: "fixture.staged",
    title: "夹具：分两次提交子任务",
    description: "Submits child `first`, waits for the gate, submits child `second`, waits for both.",
    kind: "COMPOSITE",
    params: z.strictObject({ key: z.string(), first: z.int(), second: z.int(), gate: z.string() }),
    result: z.strictObject({ outcomes: z.record(z.string(), z.string()) }),
    errors: [],
    async run(ctx, params) {
      const child = (name: string, value: number) =>
        ctx.submitChild(name, "fixture.partitioned", { key: params.key, value }, { required: true });
      await child("first", params.first);
      await ctx.step("hold", (signal) => probe.waitGate(params.gate, signal));
      await child("second", params.second);
      const { children } = await ctx.awaitChildren(["first", "second"]);
      return { outcomes: Object.fromEntries(Object.entries(children).map(([key, o]) => [key, o.state])) };
    },
  });

  const faultRun = defineJob({
    ...orchestration,
    ...version,
    type: "fixture.fault_run",
    title: "夹具：编排故障",
    description: "Its body throws, a step throws, or it returns a result that does not match the schema.",
    kind: "PLAIN",
    params: z.strictObject({ at: z.enum(["body", "step", "result", "infra"]) }),
    result: Value,
    errors: [],
    async run(ctx, params) {
      switch (params.at) {
        case "body":
          throw new Error("solver diverged");
        case "step":
          return ctx.step("explode", async () => {
            throw new Error("solver diverged");
          });
        case "infra":
          return ctx.step("explode", async () => {
            throw new Error("Connection terminated unexpectedly");
          });
        case "result":
          return { value: "x" } as unknown as { value: number };
      }
    },
  });

  const steps = defineJob({
    ...orchestration,
    ...version,
    type: "fixture.steps",
    title: "夹具：三步",
    description: "Step a, step b waiting for a gate, step c: for crash recovery.",
    kind: "PLAIN",
    params: z.strictObject({ gate: z.string() }),
    result: z.strictObject({ done: z.literal(true) }),
    errors: [],
    async run(ctx, params) {
      await ctx.step("a", () => probe.record(ctx.job_id, ctx.attempt, "a"));
      await ctx.step("b", async (signal) => {
        await probe.record(ctx.job_id, ctx.attempt, "b-start");
        await probe.waitGate(params.gate, signal);
        await probe.record(ctx.job_id, ctx.attempt, "b-end");
      });
      await ctx.step("c", () => probe.record(ctx.job_id, ctx.attempt, "c"));
      return { done: true as const };
    },
  });

  // Not deterministic on purpose: its child's parameters change with the attempt, which reuse must refuse.
  const drifting = defineJob({
    ...orchestration,
    ...version,
    type: "fixture.drifting",
    title: "夹具：参数漂移",
    description: "Child a gets the attempt number as its value; child b fails `failures` times.",
    kind: "COMPOSITE",
    params: z.strictObject({ failures: z.int().min(0) }),
    result: z.strictObject({ outcomes: z.record(z.string(), z.string()) }),
    errors: [],
    async run(ctx, params) {
      return {
        outcomes: await runChildren(ctx, [
          { key: "a", type: "fixture.ok", params: { value: ctx.attempt }, required: true },
          { key: "b", type: "fixture.flaky", params: { failures: params.failures }, required: true },
        ]),
      };
    },
  });

  // Hands back exactly what waiting returned (ADR-0015 §2): optional children's ends, with their codes.
  const collect = defineJob({
    ...orchestration,
    ...version,
    type: "fixture.collect",
    title: "夹具：收集结果",
    description: "Submits the listed children and returns what awaitChildren returned, unchanged.",
    kind: "COMPOSITE",
    params: z.strictObject({ children: z.array(ChildSpec).min(1) }),
    result: z.strictObject({ waited: z.unknown() }),
    errors: [],
    async run(ctx, params) {
      for (const child of params.children)
        await ctx.submitChild(child.key, child.type, child.params, { required: child.required });
      return { waited: await ctx.awaitChildren(params.children.map((c) => c.key)) };
    },
  });

  const deadlineParent = defineJob({
    ...parent,
    type: "fixture.deadline_parent",
    title: "夹具：限时父任务",
    timeout_ms: 30_000,
  });

  // Swallows whatever ends its attempt (a required child's failure) and returns normally.
  const swallowing = defineJob({
    ...orchestration,
    ...version,
    type: "fixture.swallowing",
    title: "夹具：吞掉结束",
    description: "Catches the error of awaiting a failing required child and returns as if nothing happened.",
    kind: "COMPOSITE",
    params: z.strictObject({}),
    result: z.strictObject({ outcomes: z.record(z.string(), z.string()) }),
    errors: [],
    async run(ctx) {
      try {
        await runChildren(ctx, [
          { key: "bad", type: "fixture.flaky", params: { failures: 1, code: "FIXTURE_BROKEN" }, required: true },
        ]);
      } catch {
        await ctx.step("swallowed", () => probe.record(ctx.job_id, ctx.attempt, "swallowed"));
      }
      return { outcomes: {} };
    },
  });

  // A step that ignores its signal and outlives the deadline, then one more step.
  const lateSteps = defineJob({
    ...orchestration,
    ...version,
    type: "fixture.late_steps",
    title: "夹具：步骤越过截止",
    description: "Step slow sleeps past the deadline without observing its signal; step after records.",
    kind: "PLAIN",
    timeout_ms: 30_000,
    params: z.strictObject({}),
    result: z.strictObject({ done: z.literal(true) }),
    errors: [],
    async run(ctx) {
      // The step "takes" 31 s of a 30 s budget: the clock jumps instead of the test sleeping.
      await ctx.step("slow", async () => clock.advance(31_000));
      await ctx.step("after", () => probe.record(ctx.job_id, ctx.attempt, "after-deadline"));
      return { done: true as const };
    },
  });

  const progress = defineJob({
    ...orchestration,
    ...version,
    type: "fixture.progress",
    title: "夹具：进度",
    description: "Reports progress around a step.",
    kind: "PLAIN",
    params: z.strictObject({}),
    result: z.strictObject({ done: z.literal(true) }),
    errors: [],
    async run(ctx) {
      await ctx.progress(1, 2);
      await ctx.step("work", async () => probe.record(ctx.job_id, ctx.attempt, "work"));
      await ctx.progress(2, 2);
      return { done: true as const };
    },
  });

  // A parent whose hook freezes `inherited`, which its children's basis takes over their own hook's.
  const hookedParent = defineJob({
    ...parent,
    type: "fixture.hooked_parent",
    title: "夹具：钩子父任务",
    async admit() {
      return { basis: { inherited: "from-parent" } };
    },
  });

  // The same failure from an orchestration step: recorded in the step's checkpoint, rethrown in workflow code.
  const rejectedStep = defineJob({
    ...orchestration,
    ...version,
    type: "fixture.rejected_step",
    title: "夹具：步骤带问题列表失败",
    description: "A step throws ALBUM_EXPORT_REJECTED with `problems`; the code does not catch it.",
    kind: "PLAIN",
    params: z.strictObject({ problems: Problems, member: z.string().default("problems") }),
    result: z.strictObject({ done: z.literal(true) }),
    errors: ["ALBUM_EXPORT_REJECTED"],
    async run(ctx, params) {
      await ctx.step("reject", async () => {
        await probe.record(ctx.job_id, ctx.attempt, "reject");
        throw rejection(params);
      });
      return { done: true as const };
    },
  });

  // A parent whose children may be parents themselves: three levels (M4's bead car is the first real one).
  const nest = defineJob({
    ...parent,
    type: "fixture.nest",
    title: "夹具：嵌套父任务",
    description: "Submits the listed children (leaves or fixture.parent) and waits for all of them.",
    childTypes: [...leafTypes.map((t) => t.type), parent.type],
  });

  return [
    ...leafTypes,
    parent,
    nest,
    faultRun,
    staged,
    rejectedStep,
    batch,
    steps,
    drifting,
    collect,
    deadlineParent,
    swallowing,
    lateSteps,
    progress,
    hookedParent,
  ];
}

export const fixtureQueues = (): QueueDeclaration[] => [
  FIXTURE_QUEUES.leaves,
  FIXTURE_QUEUES.orchestration,
  FIXTURE_QUEUES.partitioned,
  FIXTURE_QUEUES.limited,
];
