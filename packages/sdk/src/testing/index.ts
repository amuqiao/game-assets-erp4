// @erp4/sdk/testing: a fake `GameContext` for game unit tests (ADR-0028 §3): inputs and evidence are given up front,
// time and seed are fixed, progress and log lines are recorded, `fail` throws `GameFailure` like the engine expects.
import type { ComputeTask, Evidence, GameContext, InputItem } from "../context.ts";
import { GameFailure } from "../errors.ts";

export interface FakeContextOptions<P> {
  readonly params: P;
  readonly job_id?: string;
  /** Input items by source role, in order. */
  readonly inputs?: Readonly<Record<string, readonly InputItem[]>>;
  readonly evidence?: readonly Evidence[];
  /** RFC 3339; default 2026-01-01T00:00:00Z. */
  readonly now?: string;
  readonly seed?: number;
  /** Runs compute tasks in-process (e.g. by importing the task's function); without it `compute` throws. */
  readonly compute?: (task: ComputeTask<unknown, unknown>, input: unknown) => Promise<unknown>;
}

export interface FakeLogLine {
  readonly level: "info" | "warn" | "error";
  readonly event: string;
  readonly fields: Readonly<Record<string, unknown>>;
}

export interface FakeContext<P> extends GameContext<P> {
  readonly progressCalls: readonly { readonly done: number; readonly total: number }[];
  readonly logLines: readonly FakeLogLine[];
}

export function createFakeContext<P>(options: FakeContextOptions<P>): FakeContext<P> {
  const progressCalls: { done: number; total: number }[] = [];
  const logLines: FakeLogLine[] = [];
  const now = new Date(options.now ?? "2026-01-01T00:00:00Z");
  if (Number.isNaN(now.getTime())) throw new Error(`Fake context: invalid now "${options.now}"`);
  const log =
    (level: FakeLogLine["level"]) =>
    (event: string, fields: Readonly<Record<string, unknown>> = {}) => {
      logLines.push({ level, event, fields });
    };
  return {
    job_id: options.job_id ?? "00000000-0000-7000-8000-000000000000",
    params: options.params,
    progressCalls,
    logLines,
    async readInput(role, index = 0) {
      const item = options.inputs?.[role]?.[index];
      if (item === undefined) throw new Error(`Fake context: no input ${role}[${index}]`);
      return item;
    },
    async readEvidence(id) {
      const evidence = options.evidence?.find((e) => e.id === id);
      if (evidence === undefined) throw new Error(`Fake context: no evidence ${id}`);
      return evidence;
    },
    async compute<I, O>(task: ComputeTask<I, O>, input: I): Promise<O> {
      if (options.compute === undefined) throw new Error(`Fake context: no compute runner for task ${task.id}`);
      return (await options.compute(task as ComputeTask<unknown, unknown>, input)) as O;
    },
    async progress(done, total) {
      progressCalls.push({ done, total });
    },
    now: () => new Date(now.getTime()),
    seed: () => options.seed ?? 1,
    fail(code, detail) {
      throw new GameFailure(code, detail);
    },
    log: { info: log("info"), warn: log("warn"), error: log("error") },
  };
}
