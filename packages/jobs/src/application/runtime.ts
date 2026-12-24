// The single wrapper workflow every attempt runs (ADR-0014 §4, ADR-0015): start → (leaf execution loop | orchestration)
// → succeed | fail | close. Every decision comes from checkpointed step results, so a recovered or replayed workflow
// takes the same path; nothing a step returns depends on classes (`instanceof` does not survive a checkpoint). The
// engine, not orchestration code, has the last word on how an attempt ends: an end decided by the engine (a child's
// failure, the deadline, a closed tree) is kept in the attempt's closure and wins over whatever the code returns.
import { AppError, isAppError, type RequestContext, runInContext, type Tx } from "@erp4/platform";
import type { ComputeTask } from "@erp4/sdk";
import {
  type AnyJobType,
  type AttemptCharge,
  AttemptClosedError,
  type ChildrenOutcome,
  type FilesLeafJobType,
  type InputRef,
  type JobFile,
  type LeafContext,
  type LeafJobType,
  type OrchestratedJobType,
  type OrchestrationContext,
  type SuccessOutput,
  writesFiles,
} from "../contract/define.ts";
import { seedOf } from "../domain/canonical.ts";
import { asInfrastructure, isInfrastructureError, issuesDetail } from "../domain/classify.ts";
import { deadlineOf } from "../domain/deadline.ts";
import { COST_UNKNOWN, failureOf, resultInvalid, type StoredError, storedErrorOf } from "../domain/failure.ts";
import { autoRetry } from "../domain/retry.ts";
import type { ComputePool } from "../infrastructure/compute.ts";
import { DBOS, isWorkflowCancelled } from "../infrastructure/dbos.ts";
import type { JobSignals } from "../infrastructure/signals.ts";
import * as store from "../infrastructure/store.ts";
import { awaitChildren, type ParentAttempt, submitChild, type WaitResult } from "./children.ts";
import { allowedCodes, cancelWorkflows, type EngineCore } from "./core.ts";
import { fileWriter, registerFiles } from "./files.ts";
import { closeSubtree, failSubtree, guardAttempt } from "./tree.ts";

export interface RuntimeDeps {
  readonly core: EngineCore;
  readonly signals: JobSignals;
  readonly compute: ComputePool;
  readonly recheckMs: number;
}

/** What the start step recorded. */
type Started =
  | { readonly kind: "stop" }
  | { readonly kind: "fail"; readonly error: StoredError }
  | {
      readonly kind: "run";
      readonly attempt_id: string;
      readonly type: string;
      /** The Job's frozen fingerprint, compared again with this process's code on every (re)execution. */
      readonly fingerprint: string;
      readonly params: unknown;
      readonly basis: Readonly<Record<string, unknown>>;
      readonly game_id: string | null;
      readonly request_id: string;
      readonly created_at_ms: number;
      readonly deadline_ms: number | null;
      /** The orchestration attempt's start order (null for leaves), the sort key of its children's queue priority. */
      readonly run_seq: number | null;
    };

type Running = Extract<Started, { kind: "run" }>;

/** Parsed parameters (every type's `params` is a zod object). */
type Params = Record<string, unknown>;

/** A leaf type: plain or writing temporary files. */
type AnyLeafType = LeafJobType | FilesLeafJobType;

/** How the attempt ends; a file-writing leaf's success carries the files it wrote (registered on success). */
type Outcome =
  | { readonly kind: "succeeded"; readonly result: unknown; readonly files?: readonly JobFile[] }
  | { readonly kind: "failed"; readonly error: StoredError }
  | { readonly kind: "closed" };

/** Unwinds orchestration code once the engine ended the attempt; the end itself is kept in the context's closure. */
class EndAttempt extends Error {
  constructor(outcome: Outcome) {
    super(`attempt ends: ${outcome.kind}`);
    this.name = "EndAttempt";
  }
}

/** A `commit` that refused the success; carries its error out of the rolled-back transaction. */
class CommitRefused extends Error {
  readonly reason: unknown;
  /** The failure when the engine already knows it (a result that does not match its schema). */
  readonly stored: StoredError | undefined;
  constructor(reason: unknown, stored?: StoredError) {
    super("commit refused the success");
    this.reason = reason;
    this.stored = stored;
  }
}

/**
 * Never returns: the engine is stopping (ADR-0015 §8), so an error caused by the abort or by the terminated thread is
 * not a failure of the Job. Nothing is written; DBOS recovers the workflow when the worker starts again.
 */
function park(): Promise<never> {
  return new Promise<never>(() => undefined);
}

/** Errors a ctx capability lets through unmarked: business errors, a closed attempt, cancellation, aborts. */
const passesThrough = (error: unknown): boolean =>
  isAppError(error) ||
  error instanceof AttemptClosedError ||
  isWorkflowCancelled(error) ||
  (error instanceof Error && error.name === "AbortError");

/** A ctx capability: what it throws besides business errors is an infrastructure error (ADR-0014 §5). */
const infra = <T>(work: () => Promise<T>): Promise<T> => asInfrastructure(work, passesThrough);

/** One leaf execution, as its step records it. */
type Execution =
  | { readonly kind: "ok"; readonly result: unknown; readonly files?: readonly JobFile[] }
  | { readonly kind: "err"; readonly error: StoredError; readonly retryable: boolean }
  | { readonly kind: "closed" };

/** What a step of orchestration code records: its value, the error it threw in stored form, or the deadline. */
type StepRecord<T> =
  | { readonly kind: "ok"; readonly value: T }
  | { readonly kind: "error"; readonly error: StoredError }
  | { readonly kind: "timeout" };

const TRANSIENT_RETRY = {
  retriesAllowed: true,
  maxAttempts: 5,
  intervalSeconds: 0.5,
  shouldRetry: isInfrastructureError,
};

/** The deadline passed while the attempt ran (or was waiting for children). */
const TIMEOUT: StoredError = { code: "JOB_TIMEOUT", detail: "运行中超过截止时间" };
/** The attempt's start found the parent's deadline (its cap) already passed: it never ran (ADR-0015 §6). */
const TIMEOUT_QUEUED: StoredError = { code: "JOB_TIMEOUT", detail: "排队中，父 Job 的截止时间已到" };

class DeadlineExceeded extends Error {
  constructor() {
    super("deadline exceeded");
    this.name = "DeadlineExceeded";
  }
}

/** An abort signal firing when the engine's clock reaches `deadline_ms` (never when null; ADR-0015 §9). */
function deadlineSignal(core: EngineCore, deadlineMs: number | null): { signal: AbortSignal; dispose(): void } {
  const controller = new AbortController();
  if (deadlineMs === null) return { signal: controller.signal, dispose: () => undefined };
  const timer = core.clock.timer(deadlineMs, () => controller.abort(new DeadlineExceeded()));
  return { signal: controller.signal, dispose: () => timer.cancel() };
}

function rejectOnAbort(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    else signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}

const pastDeadline = (core: EngineCore, run: Running, now = core.now()) =>
  run.deadline_ms !== null && now.getTime() >= run.deadline_ms;

/** The cancel signal of the step this code runs in. */
function stepCancelSignal(what: string): AbortSignal {
  const signal = DBOS.stepStatus?.cancelSignal;
  if (signal === undefined) throw new Error(`${what} runs inside a DBOS step`);
  return signal;
}

/** `addCost`'s own keys (`<execution>:<n>`); a `recordCost` key may not look like one. */
const ADD_COST_KEY = /^[0-9]+:[0-9]+$/;

/** `recordCost` (ADR-0014 §4): the named attempt, charged once per key in the caller's transaction. */
async function recordCost(tx: Tx, charge: AttemptCharge): Promise<boolean> {
  if (charge.key === "" || ADD_COST_KEY.test(charge.key))
    throw new Error(`recordCost: key "${charge.key}" is empty or collides with addCost's keys`);
  const row = await store.readAttempt(tx, charge.job_id, charge.attempt);
  if (row === undefined) throw new Error(`recordCost: Job ${charge.job_id} has no attempt ${charge.attempt}`);
  return store.chargeAttempt(tx, row.id, charge.key, charge.cost);
}

export function createRuntime(deps: RuntimeDeps) {
  const { core } = deps;
  const inFlight = new Set<string>();

  /** The failure of an execution in the log (ADR-0014 §5): the diagnostic stays here for the codes that hide it. */
  function reportFailure(jobId: string, attempt: number, stored: StoredError, error: unknown): void {
    const named = error instanceof Error ? { error_name: error.name, error_message: error.message } : {};
    core.logger.warn(
      { event: "jobs.execution_failed", job_id: jobId, attempt, code: stored.code, ...named, err: error },
      "job execution failed",
    );
  }

  async function start(jobId: string, attempt: number): Promise<Started> {
    return core.database.transaction(async (tx): Promise<Started> => {
      const path = await store.lockPath(tx, jobId);
      const self = path.at(-1);
      if (self === undefined || self.id !== jobId) throw new Error(`Job ${jobId} does not exist`);
      const row = await store.readAttempt(tx, jobId, attempt);
      if (row === undefined || self.current_attempt !== attempt || (row.state !== "QUEUED" && row.state !== "RUNNING"))
        return { kind: "stop" };
      const now = core.now();
      if (path.slice(0, -1).some((node) => node.state !== "QUEUED" && node.state !== "RUNNING")) {
        await store.finishAttempt(tx, jobId, attempt, { state: "CANCELED", now });
        return { kind: "stop" };
      }
      const type = core.types.get(self.type);
      // The deadline counts from the first start and is decided once (ADR-0015 §6): a replay of this step keeps it.
      const deadline =
        row.deadline ??
        (type === undefined ? null : deadlineOf(row.started_at ?? now, type.timeout_ms, row.deadline_cap));
      const started = await store.markRunning(tx, jobId, attempt, now, {
        deadline,
        takeRunSeq: type?.execution === "ORCHESTRATED",
      });
      if (started === null) return { kind: "stop" };
      if (type === undefined)
        return { kind: "fail", error: { code: "JOB_BASIS_CHANGED", detail: `type ${self.type} is gone` } };
      if (core.fingerprints.get(type.type) !== self.basis.fingerprint)
        return { kind: "fail", error: { code: "JOB_BASIS_CHANGED" } };
      if (started.deadline !== null && now.getTime() >= started.deadline.getTime())
        return {
          kind: "fail",
          error: row.deadline_cap !== null && now.getTime() >= row.deadline_cap.getTime() ? TIMEOUT_QUEUED : TIMEOUT,
        };
      return {
        kind: "run",
        attempt_id: row.id,
        type: type.type,
        fingerprint: self.basis.fingerprint,
        params: self.params,
        basis: self.basis,
        game_id: self.game_id,
        request_id: self.request_id,
        created_at_ms: self.created_at.getTime(),
        deadline_ms: started.deadline === null ? null : started.deadline.getTime(),
        run_seq: started.run_seq,
      };
    });
  }

  /**
   * The success transaction: the late-write guard, the deadline (an attempt is not a success after it), then the
   * type's `commit`. Only a `commit` that throws (not transiently) turns into a business failure; any other error is
   * the engine's and propagates.
   */
  async function succeed(
    type: AnyJobType,
    jobId: string,
    attempt: number,
    run: Running,
    result: unknown,
    files: readonly JobFile[] | undefined,
  ): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: StoredError }> {
    let verdict: { readonly kind: "done"; readonly workflows: readonly string[] } | { readonly kind: "timeout" };
    try {
      verdict = await core.database.transaction(async (tx) => {
        const now = core.now();
        if ((await guardAttempt(tx, jobId, attempt, now)) === "closed") return { kind: "done", workflows: [] };
        if (pastDeadline(core, run, now)) return { kind: "timeout" };
        let output: SuccessOutput<unknown> = { result };
        if (type.commit !== undefined) {
          try {
            output = await type.commit(tx, {
              job_id: jobId,
              game_id: run.game_id,
              attempt,
              params: type.params.parse(run.params),
              basis: run.basis,
              result,
            });
          } catch (error) {
            if (isInfrastructureError(error)) throw error;
            throw new CommitRefused(error);
          }
          // The final result is the type's contract (ADR-0014 §4, §6): checked before it is stored.
          const parsed = type.result.safeParse(output.result);
          if (!parsed.success) throw new CommitRefused(parsed.error, resultInvalid(parsed.error));
          output = { ...output, result: parsed.data };
        }
        // The type's result is checked; the engine adds the shell's files[] next to its fields (ADR-0014 §6).
        if (files !== undefined) {
          if (typeof output.result !== "object" || output.result === null || Array.isArray(output.result))
            throw new CommitRefused(new Error("a file-writing type's result is not an object"), {
              code: "JOB_RESULT_INVALID",
              detail: "(root): a file-writing type's result must be an object",
            });
          output = { ...output, result: { ...output.result, files: await registerFiles(tx, jobId, files, now) } };
        }
        await store.insertOutputs(tx, jobId, output.outputs ?? []);
        // Optional children still running when the parent ends are closed with it.
        const closed = await closeSubtree(tx, jobId, attempt, { state: "SUCCEEDED", now, result: output.result });
        return { kind: "done", workflows: closed.workflows };
      });
    } catch (error) {
      if (!(error instanceof CommitRefused)) throw error;
      core.logger.warn({ event: "jobs.commit_failed", err: error.reason }, "success transaction refused");
      const stored = error.stored ?? storedErrorOf(error.reason, allowedCodes(type), "engine");
      reportFailure(jobId, attempt, stored, error.reason);
      return { ok: false, error: stored };
    }
    if (verdict.kind === "timeout") return { ok: false, error: TIMEOUT };
    await cancelWorkflows(core, verdict.workflows);
    return { ok: true };
  }

  async function fail(jobId: string, attempt: number, attemptId: string | null, error: StoredError): Promise<void> {
    const failure = failureOf(core.errors, error);
    const unknownCostOf = error.code === COST_UNKNOWN ? attemptId : null;
    const { workflows } = await core.database.transaction((tx) =>
      failSubtree(tx, jobId, attempt, failure, core.now(), unknownCostOf),
    );
    await cancelWorkflows(core, workflows);
  }

  async function close(jobId: string, attempt: number): Promise<void> {
    const workflows = await core.database.transaction(
      async (tx) => (await closeSubtree(tx, jobId, attempt, { state: "CANCELED", now: core.now() })).workflows,
    );
    await cancelWorkflows(core, workflows);
  }

  function baseContext<P>(jobId: string, attempt: number, run: Running, params: P) {
    return {
      job_id: jobId,
      attempt,
      game_id: run.game_id,
      params,
      basis: run.basis,
      now: () => new Date(run.created_at_ms),
      seed: () => seedOf(jobId),
      log: core.logger,
    };
  }

  /** One leaf execution inside its step: guard, deadline, run against cancel and deadline, record the outcome. */
  async function executeOnce(
    type: AnyLeafType,
    jobId: string,
    attempt: number,
    run: Running,
    params: Params,
    executed: number,
  ): Promise<Execution> {
    const alive = await core.database.transaction((tx) => guardAttempt(tx, jobId, attempt, core.now()));
    if (alive === "closed") return { kind: "closed" };
    // Past the deadline (a backoff outlived it) nothing starts: no paid call is made just to be judged late.
    if (pastDeadline(core, run)) return { kind: "err", error: TIMEOUT, retryable: true };
    const cancel = stepCancelSignal("A leaf execution");
    const deadline = deadlineSignal(core, run.deadline_ms);
    const signal = AbortSignal.any([cancel, deadline.signal]);
    // A crashed step runs again from its start and adds the same spending under the same keys (counted once).
    let costs = 0;
    const files = writesFiles(type) ? fileWriter(core.storage, jobId) : undefined;
    const ctx: LeafContext<Params> = {
      ...baseContext(jobId, attempt, run, params),
      progress: (done, total) =>
        infra(() =>
          core.database.transaction((tx) => store.setProgress(tx, jobId, attempt, { done, failed: 0, total })),
        ),
      signal,
      addCost: (micros) => {
        costs += 1;
        const key = `${executed}:${costs}`;
        return infra(() =>
          core.database.transaction(async (tx) => {
            await store.addAttemptCost(tx, run.attempt_id, key, micros);
          }),
        );
      },
      compute: <I, O>(task: ComputeTask<I, O>, input: I) => deps.compute.run(task, input, signal),
      deadline_ms: run.deadline_ms,
      guard: (tx) =>
        infra(async () => {
          if ((await guardAttempt(tx, jobId, attempt, core.now())) === "closed")
            throw new AttemptClosedError(jobId, attempt);
        }),
      recordCost: (tx, charge) => infra(() => recordCost(tx, charge)),
      ...(files === undefined
        ? {}
        : {
            writeFile: (name: string, mediaType: string, bytes: Uint8Array) =>
              infra(() => files.writeFile(name, mediaType, bytes)),
          }),
    };
    try {
      // A file-writing type gets `writeFile` in its context (FilesLeafContext) and returns `{ value, files }`.
      const execute = type.execute as (context: LeafContext<Params>, p: Params) => Promise<unknown>;
      const returned = await Promise.race([execute(ctx, params), rejectOnAbort(deadline.signal)]);
      const value = files === undefined ? returned : (returned as { value?: unknown } | null)?.value;
      const written = files?.filesOf((returned as { files?: unknown } | null)?.files);
      // With a commit the execution returns references for it; without one, its value is the result, checked here.
      let result = value;
      if (type.commit === undefined) {
        const parsed = type.result.safeParse(value);
        if (!parsed.success) {
          const stored = resultInvalid(parsed.error);
          reportFailure(jobId, attempt, stored, parsed.error);
          return { kind: "err", error: stored, retryable: false };
        }
        result = parsed.data;
      }
      return written === undefined ? { kind: "ok", result } : { kind: "ok", result, files: written };
    } catch (error) {
      if (deadline.signal.aborted && !cancel.aborted) return { kind: "err", error: TIMEOUT, retryable: true };
      if (cancel.aborted) throw error;
      // `guard` found the attempt closed: the engine ends it as closed, whatever the code did after.
      if (error instanceof AttemptClosedError && error.job_id === jobId && error.attempt === attempt)
        return { kind: "closed" };
      if (core.stopping()) return park();
      const stored = storedErrorOf(error, allowedCodes(type), "code");
      reportFailure(jobId, attempt, stored, error);
      return { kind: "err", error: stored, retryable: failureOf(core.errors, stored).retryable };
    } finally {
      deadline.dispose();
    }
  }

  /** Leaf: one step per execution; the engine-level automatic retry loop between them (ADR-0015 §5). */
  async function runLeaf(
    type: AnyLeafType,
    jobId: string,
    attempt: number,
    run: Running,
    params: Params,
  ): Promise<Outcome> {
    for (let executed = 1; ; executed += 1) {
      const execution = await DBOS.runStep(() => executeOnce(type, jobId, attempt, run, params, executed), {
        name: `execute#${executed}`,
        retriesAllowed: false,
      });
      if (execution.kind === "closed") return { kind: "closed" };
      if (execution.kind === "ok")
        return execution.files === undefined
          ? { kind: "succeeded", result: execution.result }
          : { kind: "succeeded", result: execution.result, files: execution.files };
      const decision = autoRetry(type.retry, executed, execution.error, execution.retryable);
      if (!decision.retry) return { kind: "failed", error: execution.error };
      await DBOS.runStep(() => core.database.transaction((tx) => store.setAutoRetries(tx, run.attempt_id, executed)), {
        name: `auto_retry#${executed}`,
        ...TRANSIENT_RETRY,
      });
      // Durable; a cancel during it takes effect on the copy at once and stops the workflow when it wakes.
      await DBOS.sleep(decision.delayMs);
    }
  }

  /**
   * The context orchestration code sees, and the attempt's end once the engine decided it. Every capability reserves
   * its step synchronously (replay order stays the same under concurrency); once the attempt ended, every call throws
   * again without running anything, and whatever the code does with the error, `ended()` decides the outcome.
   */
  function orchestrationContext(
    type: OrchestratedJobType,
    jobId: string,
    attempt: number,
    run: Running,
    params: Params,
  ): { readonly ctx: OrchestrationContext<Params>; ended(): Outcome | undefined } {
    const allowed = allowedCodes(type);
    const parent: ParentAttempt = {
      job_id: jobId,
      attempt,
      type: type.type,
      deadline_ms: run.deadline_ms,
      run_seq: run.run_seq,
    };
    let ended: Outcome | undefined;

    const end = (outcome: Outcome): never => {
      ended ??= outcome;
      throw new EndAttempt(ended);
    };

    /** Runs a capability: refused once ended; an engine error (retries used up) ends the attempt, never the code. */
    async function capability<T>(work: () => Promise<T>): Promise<T> {
      if (ended !== undefined) throw new EndAttempt(ended);
      try {
        const value = await work();
        if (ended !== undefined) throw new EndAttempt(ended);
        return value;
      } catch (error) {
        if (error instanceof EndAttempt || error instanceof AppError || isWorkflowCancelled(error)) throw error;
        if (core.stopping()) return park();
        core.logger.warn({ event: "jobs.engine_step_failed", err: error }, "engine step failed");
        return end({ kind: "failed", error: storedErrorOf(error, allowed, "engine") });
      }
    }

    /** A step of orchestration code, raced against the deadline; its own errors come back as AppError. */
    const step = <T>(
      name: string,
      work: (signal: AbortSignal, compute: LeafContext<Params>["compute"]) => Promise<T>,
    ): Promise<T> =>
      capability(async () => {
        const record = await DBOS.reserveStep().run(
          async (): Promise<StepRecord<T>> => {
            const cancel = stepCancelSignal("An orchestration step");
            if (pastDeadline(core, run)) return { kind: "timeout" };
            const deadline = deadlineSignal(core, run.deadline_ms);
            try {
              const signal = AbortSignal.any([cancel, deadline.signal]);
              const value = await Promise.race([
                work(signal, (task, input) => deps.compute.run(task, input, signal)),
                rejectOnAbort(deadline.signal),
              ]);
              return { kind: "ok", value };
            } catch (error) {
              if (deadline.signal.aborted && !cancel.aborted) return { kind: "timeout" };
              if (cancel.aborted) throw error;
              if (core.stopping()) return park();
              const stored = storedErrorOf(error, allowed, "code");
              reportFailure(jobId, attempt, stored, error);
              return { kind: "error", error: stored };
            } finally {
              deadline.dispose();
            }
          },
          { name },
        );
        if (record.kind === "timeout") return end({ kind: "failed", error: TIMEOUT });
        if (record.kind === "ok") return record.value;
        // Back from the checkpoint as plain data: the code, the detail and the registered extension members.
        throw new AppError(record.error.code, {
          ...(record.error.detail === undefined ? {} : { detail: record.error.detail }),
          ...(record.error.extensions === undefined ? {} : { extensions: record.error.extensions }),
        });
      });

    const ctx: OrchestrationContext<Params> = {
      ...baseContext(jobId, attempt, run, params),
      // A step of its own: written once, never again on replay; a transient error is retried, not handed to the code.
      progress: (done, total) =>
        capability(() =>
          DBOS.reserveStep().run(
            () => core.database.transaction((tx) => store.setProgress(tx, jobId, attempt, { done, failed: 0, total })),
            { name: "progress", ...TRANSIENT_RETRY },
          ),
        ),
      step,
      compute: <I, O>(task: ComputeTask<I, O>, input: I) =>
        step(`compute:${task.id}`, (_, compute) => compute(task, input)),
      submitChild: (callKey, childType, childParams, options) =>
        capability(async () => {
          const inputs: readonly InputRef[] = options.inputs ?? [];
          const result = await DBOS.reserveStep().run(
            () =>
              submitChild(core, parent, {
                callKey,
                type: childType,
                params: childParams,
                required: options.required,
                inputs,
              }),
            { name: `submit:${callKey}`, ...TRANSIENT_RETRY },
          );
          if (result.kind === "closed") end({ kind: "closed" });
          if (result.kind === "refused") end({ kind: "failed", error: result.error });
        }),
      awaitChildren: (callKeys): Promise<ChildrenOutcome> =>
        capability(async () => {
          const result: WaitResult = await DBOS.reserveStep().run(
            () =>
              awaitChildren(core, deps.signals, deps.recheckMs, parent, callKeys, stepCancelSignal("awaitChildren")),
            { name: `await:${callKeys.join(",")}`, ...TRANSIENT_RETRY },
          );
          switch (result.kind) {
            case "done":
              return { kind: "DONE", children: result.children };
            case "closed":
              return end({ kind: "closed" });
            case "timeout":
              return end({ kind: "failed", error: TIMEOUT });
            case "required_failed":
              return end({
                kind: "failed",
                error: {
                  code: "JOB_CHILD_FAILED",
                  detail: result.call_key,
                  retryable: result.retryable,
                },
              });
          }
        }),
    };
    return { ctx, ended: () => ended };
  }

  async function runOrchestrated(
    type: OrchestratedJobType,
    jobId: string,
    attempt: number,
    run: Running,
    params: Params,
  ): Promise<Outcome> {
    const { ctx, ended } = orchestrationContext(type, jobId, attempt, run, params);
    let value: unknown;
    try {
      value = await type.run(ctx, params);
    } catch (error) {
      // The engine's end wins over whatever the code threw instead (it may have caught and replaced it).
      const end = ended();
      if (end !== undefined) return end;
      throw error;
    }
    // ... and over a normal return after the code swallowed it.
    const end = ended();
    if (end !== undefined) return end;
    if (type.commit !== undefined) return { kind: "succeeded", result: value };
    const parsed = type.result.safeParse(value);
    if (!parsed.success) {
      const stored = resultInvalid(parsed.error);
      reportFailure(jobId, attempt, stored, parsed.error);
      return { kind: "failed", error: stored };
    }
    return { kind: "succeeded", result: parsed.data };
  }

  /** The workflow body; registered once per process as ATTEMPT_WORKFLOW. */
  async function runAttempt(jobId: string, attempt: number): Promise<void> {
    const workflowId = DBOS.workflowID ?? `${jobId}#${attempt}`;
    inFlight.add(workflowId);
    try {
      const started = await DBOS.runStep(() => start(jobId, attempt), { name: "start", ...TRANSIENT_RETRY });
      if (started.kind === "stop") return;
      if (started.kind === "fail") {
        await DBOS.runStep(() => fail(jobId, attempt, null, started.error), { name: "fail", ...TRANSIENT_RETRY });
        return;
      }
      // The start step is checkpointed: a worker running other code that recovers this workflow replays it, so the
      // fingerprint is compared again here. The end is written directly, not as a step: the checkpoints recorded
      // after `start` belong to the old code and would clash with any step name; the write is conditional on the
      // attempt still running, so writing it again is harmless (a transient failure leaves it to reconciliation).
      const type = core.types.get(started.type);
      if (type === undefined || core.fingerprints.get(type.type) !== started.fingerprint) {
        core.logger.warn({ event: "jobs.basis_changed_on_recovery", job_id: jobId, attempt }, "code changed");
        await fail(jobId, attempt, started.attempt_id, { code: "JOB_BASIS_CHANGED" });
        return;
      }
      const parsedParams = type.params.safeParse(started.params);
      if (!parsedParams.success) {
        // The frozen parameters no longer fit the code's schema: the basis changed, not the Job's fault (ADR-0014 §5).
        core.logger.warn({ event: "jobs.basis_changed_on_recovery", job_id: jobId, attempt }, "params schema changed");
        await fail(jobId, attempt, started.attempt_id, {
          code: "JOB_BASIS_CHANGED",
          detail: issuesDetail(parsedParams.error),
        });
        return;
      }
      const params = parsedParams.data as Params;
      const context: RequestContext = {
        request_id: started.request_id,
        source: "JOB",
        job_id: jobId,
        attempt,
        job_type: type.type,
        module: "jobs",
        ...(started.game_id === null ? {} : { game_id: started.game_id }),
      };
      await runInContext(context, async () => {
        let outcome: Outcome;
        try {
          outcome =
            type.execution === "LEAF"
              ? await runLeaf(type, jobId, attempt, started, params)
              : await runOrchestrated(type, jobId, attempt, started, params);
        } catch (error) {
          if (isWorkflowCancelled(error)) throw error;
          if (core.stopping()) return park();
          // Only orchestration code is Job code here; a leaf's own errors were classified inside its step.
          const stored = storedErrorOf(
            error,
            allowedCodes(type),
            type.execution === "ORCHESTRATED" ? "code" : "engine",
          );
          reportFailure(jobId, attempt, stored, error);
          outcome = { kind: "failed", error: stored };
        }
        if (outcome.kind === "succeeded") {
          const { result, files } = outcome;
          const committed = await DBOS.runStep(() => succeed(type, jobId, attempt, started, result, files), {
            name: "succeed",
            ...TRANSIENT_RETRY,
          });
          if (!committed.ok) outcome = { kind: "failed", error: committed.error };
        }
        if (outcome.kind === "failed") {
          const error = outcome.error;
          await DBOS.runStep(() => fail(jobId, attempt, started.attempt_id, error), {
            name: "fail",
            ...TRANSIENT_RETRY,
          });
        } else if (outcome.kind === "closed")
          await DBOS.runStep(() => close(jobId, attempt), { name: "close", ...TRANSIENT_RETRY });
      });
    } finally {
      inFlight.delete(workflowId);
    }
  }

  return {
    runAttempt,
    inFlight: (): string[] => [...inFlight],
  };
}
