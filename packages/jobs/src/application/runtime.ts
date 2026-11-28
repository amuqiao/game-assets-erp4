// The single wrapper workflow every attempt runs (ADR-0014 §4, ADR-0015): start → (leaf execution loop | orchestration)
// → succeed | fail | close. Every decision comes from checkpointed step results, so a recovered or replayed workflow
// takes the same path; nothing a step returns depends on classes (`instanceof` does not survive a checkpoint).
import { AppError, type RequestContext, runInContext } from "@erp4/platform";
import type { ComputeTask } from "@erp4/sdk";
import type {
  AnyJobType,
  ChildrenOutcome,
  InputRef,
  LeafContext,
  LeafJobType,
  Micros,
  OrchestratedJobType,
  OrchestrationContext,
} from "../contract/define.ts";
import { seedOf } from "../domain/canonical.ts";
import { sumCosts } from "../domain/cost.ts";
import { COST_UNKNOWN, failureOf, type StoredError, storedErrorOf } from "../domain/failure.ts";
import { autoRetry } from "../domain/retry.ts";
import type { ComputePool } from "../infrastructure/compute.ts";
import { DBOS, isWorkflowCancelled } from "../infrastructure/dbos.ts";
import type { JobSignals } from "../infrastructure/signals.ts";
import * as store from "../infrastructure/store.ts";
import { isTransientDatabaseError } from "../infrastructure/transient.ts";
import { awaitChildren, type ParentAttempt, submitChild, type WaitResult } from "./children.ts";
import { allowedCodes, cancelWorkflows, type EngineCore } from "./core.ts";
import { closeSubtree, guardAttempt } from "./tree.ts";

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
      readonly params: unknown;
      readonly game_id: string | null;
      readonly request_id: string;
      readonly created_at_ms: number;
      readonly deadline_ms: number | null;
    };

type Running = Extract<Started, { kind: "run" }>;

/** Parsed parameters (every type's `params` is a zod object). */
type Params = Record<string, unknown>;

/** How the attempt ends. */
type Outcome =
  | { readonly kind: "succeeded"; readonly result: unknown }
  | { readonly kind: "failed"; readonly error: StoredError }
  | { readonly kind: "closed" };

/** Ends the attempt from inside workflow code (a closed tree, a timeout, a child's failure); never checkpointed. */
class EndAttempt extends Error {
  readonly outcome: Outcome;
  constructor(outcome: Outcome) {
    super(`attempt ends: ${outcome.kind}`);
    this.outcome = outcome;
  }
}

/** One leaf execution, as its step records it. */
type Execution =
  | { readonly kind: "ok"; readonly result: unknown }
  | { readonly kind: "err"; readonly error: StoredError; readonly retryable: boolean }
  | { readonly kind: "closed" };

/** What a step of orchestration code records: its value, or the error it threw in stored form. */
type StepRecord<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: StoredError };

const TRANSIENT_RETRY = {
  retriesAllowed: true,
  maxAttempts: 5,
  intervalSeconds: 0.5,
  shouldRetry: isTransientDatabaseError,
};

class DeadlineExceeded extends Error {
  constructor() {
    super("deadline exceeded");
    this.name = "DeadlineExceeded";
  }
}

/** An abort signal firing at `deadline_ms` (never when null), with a timer that does not keep the process alive. */
function deadlineSignal(core: EngineCore, deadlineMs: number | null): { signal: AbortSignal; dispose(): void } {
  const controller = new AbortController();
  if (deadlineMs === null) return { signal: controller.signal, dispose: () => undefined };
  const timer = setTimeout(
    () => controller.abort(new DeadlineExceeded()),
    Math.max(0, deadlineMs - core.now().getTime()),
  );
  timer.unref();
  return { signal: controller.signal, dispose: () => clearTimeout(timer) };
}

function rejectOnAbort(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    else signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}

export function createRuntime(deps: RuntimeDeps) {
  const { core } = deps;
  const inFlight = new Set<string>();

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
      await store.markRunning(tx, jobId, attempt, now);
      const type = core.types.get(self.type);
      if (type === undefined)
        return { kind: "fail", error: { code: "JOB_BASIS_CHANGED", detail: `type ${self.type} is gone` } };
      if (core.fingerprints.get(type.type) !== self.basis.fingerprint)
        return { kind: "fail", error: { code: "JOB_BASIS_CHANGED" } };
      if (row.deadline !== null && now.getTime() >= row.deadline.getTime())
        return { kind: "fail", error: { code: "JOB_TIMEOUT" } };
      return {
        kind: "run",
        attempt_id: row.id,
        type: type.type,
        params: self.params,
        game_id: self.game_id,
        request_id: self.request_id,
        created_at_ms: self.created_at.getTime(),
        deadline_ms: row.deadline === null ? null : row.deadline.getTime(),
      };
    });
  }

  /** The success transaction; a type's `commit` that throws (not transiently) turns the attempt into a failure. */
  async function succeed(
    type: AnyJobType,
    jobId: string,
    attempt: number,
    run: Running,
    result: unknown,
  ): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: StoredError }> {
    let workflows: readonly string[];
    try {
      workflows = await core.database.transaction(async (tx) => {
        const now = core.now();
        if ((await guardAttempt(tx, jobId, attempt, now)) === "closed") return [];
        const output =
          type.commit === undefined
            ? {}
            : await type.commit(tx, { job_id: jobId, game_id: run.game_id, attempt, result });
        await store.insertOutputs(tx, jobId, output.outputs ?? []);
        // Optional children still running when the parent ends are closed with it.
        return (await closeSubtree(tx, jobId, attempt, { state: "SUCCEEDED", now, result })).workflows;
      });
    } catch (error) {
      if (isTransientDatabaseError(error)) throw error;
      core.logger.warn({ event: "jobs.commit_failed", err: error }, "success transaction failed");
      return { ok: false, error: storedErrorOf(error, allowedCodes(type)) };
    }
    await cancelWorkflows(core, workflows);
    return { ok: true };
  }

  async function fail(jobId: string, attempt: number, attemptId: string | null, error: StoredError): Promise<void> {
    const failure = failureOf(core.errors, error);
    const workflows = await core.database.transaction(async (tx) => {
      const now = core.now();
      if (error.code === COST_UNKNOWN && attemptId !== null) {
        const row = await store.lockAttempt(tx, attemptId);
        await store.setAttemptCost(tx, attemptId, { status: "PENDING", micros: row?.cost?.micros ?? {} });
      }
      return (await closeSubtree(tx, jobId, attempt, { state: "FAILED", now, failure })).workflows;
    });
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
      now: () => new Date(run.created_at_ms),
      seed: () => seedOf(jobId),
      log: core.logger,
      progress: async (done: number, total: number) => {
        await core.database.transaction((tx) => store.setProgress(tx, jobId, attempt, { done, failed: 0, total }));
      },
    };
  }

  async function addCost(attemptId: string, micros: Micros): Promise<void> {
    await core.database.transaction(async (tx) => {
      const row = await store.lockAttempt(tx, attemptId);
      if (row === undefined) throw new Error(`Attempt ${attemptId} does not exist`);
      const total = sumCosts([row.cost, { status: "CONFIRMED", micros }]);
      if (total !== null) await store.setAttemptCost(tx, attemptId, total);
    });
  }

  /** One leaf execution inside its step: guard, run against cancel and deadline, record the outcome. */
  async function executeOnce(
    type: LeafJobType,
    jobId: string,
    attempt: number,
    run: Running,
    params: Params,
  ): Promise<Execution> {
    const alive = await core.database.transaction((tx) => guardAttempt(tx, jobId, attempt, core.now()));
    if (alive === "closed") return { kind: "closed" };
    const cancel = DBOS.stepStatus?.cancelSignal;
    if (cancel === undefined) throw new Error("A leaf execution runs inside a DBOS step");
    const deadline = deadlineSignal(core, run.deadline_ms);
    const signal = AbortSignal.any([cancel, deadline.signal]);
    const ctx: LeafContext<Params> = {
      ...baseContext(jobId, attempt, run, params),
      signal,
      addCost: (micros) => addCost(run.attempt_id, micros),
      compute: <I, O>(task: ComputeTask<I, O>, input: I) => deps.compute.run(task, input, signal),
    };
    try {
      const value = await Promise.race([type.execute(ctx, params), rejectOnAbort(deadline.signal)]);
      return { kind: "ok", result: type.result.parse(value) };
    } catch (error) {
      if (deadline.signal.aborted && !cancel.aborted)
        return { kind: "err", error: { code: "JOB_TIMEOUT" }, retryable: true };
      if (cancel.aborted) throw error;
      core.logger.warn({ event: "jobs.execution_failed", err: error }, "leaf execution failed");
      const stored = storedErrorOf(error, allowedCodes(type));
      return { kind: "err", error: stored, retryable: failureOf(core.errors, stored).retryable };
    } finally {
      deadline.dispose();
    }
  }

  /** Leaf: one step per execution; the engine-level automatic retry loop between them (ADR-0015 §5). */
  async function runLeaf(
    type: LeafJobType,
    jobId: string,
    attempt: number,
    run: Running,
    params: Params,
  ): Promise<Outcome> {
    for (let executed = 1; ; executed += 1) {
      const execution = await DBOS.runStep(() => executeOnce(type, jobId, attempt, run, params), {
        name: `execute#${executed}`,
        retriesAllowed: false,
      });
      if (execution.kind === "closed") return { kind: "closed" };
      if (execution.kind === "ok") return { kind: "succeeded", result: execution.result };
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

  /** A step of orchestration code: errors are recorded as values and rethrown as AppError in workflow code. */
  function orchestrationStep<T>(
    name: string,
    allowed: ReadonlySet<string>,
    work: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const reservation = DBOS.reserveStep();
    return reservation
      .run(
        async (): Promise<StepRecord<T>> => {
          const signal = DBOS.stepStatus?.cancelSignal;
          if (signal === undefined) throw new Error("An orchestration step runs inside a DBOS step");
          try {
            return { ok: true, value: await work(signal) };
          } catch (error) {
            if (signal.aborted) throw error;
            return { ok: false, error: storedErrorOf(error, allowed) };
          }
        },
        { name },
      )
      .then((record) => {
        if (record.ok) return record.value;
        throw new AppError(record.error.code, record.error.detail === undefined ? {} : { detail: record.error.detail });
      });
  }

  function orchestrationContext(
    type: OrchestratedJobType,
    jobId: string,
    attempt: number,
    run: Running,
    params: Params,
  ): OrchestrationContext<Params> {
    const allowed = allowedCodes(type);
    const parent: ParentAttempt = { job_id: jobId, attempt, type: type.type, deadline_ms: run.deadline_ms };
    return {
      ...baseContext(jobId, attempt, run, params),
      step: (name, work) => orchestrationStep(name, allowed, work),
      compute: <I, O>(task: ComputeTask<I, O>, input: I) =>
        orchestrationStep(`compute:${task.id}`, allowed, async (cancel) => {
          const deadline = deadlineSignal(core, run.deadline_ms);
          try {
            return await deps.compute.run(task, input, AbortSignal.any([cancel, deadline.signal]));
          } catch (error) {
            if (deadline.signal.aborted && !cancel.aborted) throw new AppError("JOB_TIMEOUT");
            throw error;
          } finally {
            deadline.dispose();
          }
        }),
      submitChild: async (callKey, childType, childParams, options) => {
        const reservation = DBOS.reserveStep();
        const inputs: readonly InputRef[] = options.inputs ?? [];
        const result = await reservation.run(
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
        if (result.kind === "closed") throw new EndAttempt({ kind: "closed" });
        if (result.kind === "refused") throw new EndAttempt({ kind: "failed", error: result.error });
      },
      awaitChildren: async (callKeys): Promise<ChildrenOutcome> => {
        const reservation = DBOS.reserveStep();
        const result: WaitResult = await reservation.run(
          () => {
            const signal = DBOS.stepStatus?.cancelSignal;
            if (signal === undefined) throw new Error("awaitChildren runs inside a DBOS step");
            return awaitChildren(core, deps.signals, deps.recheckMs, parent, callKeys, signal);
          },
          { name: `await:${callKeys.join(",")}`, ...TRANSIENT_RETRY },
        );
        switch (result.kind) {
          case "done":
            return { children: result.children };
          case "closed":
            throw new EndAttempt({ kind: "closed" });
          case "timeout":
            throw new EndAttempt({ kind: "failed", error: { code: "JOB_TIMEOUT" } });
          case "required_failed":
            throw new EndAttempt({
              kind: "failed",
              error: {
                code: "JOB_CHILD_FAILED",
                detail: result.call_key,
                // A child's failure is as retryable as the child; a canceled child can run again.
                retryable: result.child.state === "FAILED" ? result.child.retryable : true,
              },
            });
        }
      },
    };
  }

  async function runOrchestrated(
    type: OrchestratedJobType,
    jobId: string,
    attempt: number,
    run: Running,
    params: Params,
  ): Promise<Outcome> {
    const value = await type.run(orchestrationContext(type, jobId, attempt, run, params), params);
    const parsed = type.result.safeParse(value);
    if (!parsed.success)
      return { kind: "failed", error: { code: "INTERNAL_ERROR", detail: "result does not match its schema" } };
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
      const type = core.types.get(started.type) as AnyJobType;
      const params = type.params.parse(started.params) as Params;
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
          if (error instanceof EndAttempt) outcome = error.outcome;
          else {
            core.logger.warn({ event: "jobs.attempt_failed", err: error }, "orchestration failed");
            outcome = { kind: "failed", error: storedErrorOf(error, allowedCodes(type)) };
          }
        }
        if (outcome.kind === "succeeded") {
          const result = outcome.result;
          const committed = await DBOS.runStep(() => succeed(type, jobId, attempt, started, result), {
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
