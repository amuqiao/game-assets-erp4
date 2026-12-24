// The CPU thread pool behind `ctx.compute` (ADR-0015 §8): piscina, one pool per worker process. A task names the
// module file and export the thread loads; aborting the signal terminates the thread and piscina replaces it. A task's
// `transfer` lists the input buffers handed to the thread as piscina's `transferList` (moved, not copied; ADR-0014 §4);
// the task file returns large buffers with `Piscina.move` so they come back the same way, or declares `moveResult` and
// the engine's runner (`compute-runner.ts`) moves its result.

import { AppError } from "@erp4/platform";
import { type ComputeTask, GameFailure } from "@erp4/sdk";
import { Piscina } from "piscina";
import { InfrastructureError, TaskCodeError } from "../domain/classify.ts";
import type { RunnerInput, SerializedTaskError, TaskFailed, TaskReturned } from "./compute-runner.ts";

/** The thread-side runner every task goes through. */
const RUNNER_FILE = new URL("./compute-runner.ts", import.meta.url).href;

type RunTransferList = NonNullable<NonNullable<Parameters<Piscina["run"]>[1]>["transferList"]>;

/**
 * piscina wants an array (it rejects anything else at run time), but its `TransferList` type is inferred from
 * `MessagePort.postMessage`'s last overload, which current @types/node declares with an options object; the cast only
 * restores the array type piscina actually takes.
 */
function asTransferList(buffers: readonly ArrayBuffer[]): RunTransferList {
  return [...buffers] as unknown as RunTransferList;
}

export interface ComputePool {
  run<I, O>(task: ComputeTask<I, O>, input: I, signal: AbortSignal): Promise<O>;
  close(): Promise<void>;
}

/** The envelope shapes the runner returns (a moved buffer comes back bare). */
function isFailed(value: unknown): value is TaskFailed {
  return typeof value === "object" && value !== null && "taskError" in value && Object.keys(value).length === 1;
}

function isReturned(value: unknown): value is TaskReturned {
  return typeof value === "object" && value !== null && "returned" in value && Object.keys(value).length === 1;
}

/**
 * The error a task threw, rebuilt from its serialized form (ADR-0014 §5): a GameFailure or AppError keeps its code and detail (the
 * structured clone of an Error loses them), anything else becomes a `TaskCodeError` that keeps the name.
 */
function rebuild(failed: SerializedTaskError): Error {
  if (failed.name === "AppError" && failed.code !== undefined)
    return new AppError(failed.code, failed.detail === undefined ? {} : { detail: failed.detail });
  if (failed.name === "GameFailure" && failed.code !== undefined) return new GameFailure(failed.code, failed.detail);
  return new TaskCodeError(failed.name, failed.message, failed.code);
}

export function createComputePool(threads: number): ComputePool {
  const pool = new Piscina({ minThreads: 0, maxThreads: threads, idleTimeout: 30_000 });
  return {
    async run<I, O>(task: ComputeTask<I, O>, input: I, signal: AbortSignal): Promise<O> {
      const transferList = task.transfer?.(input);
      const transfer = transferList === undefined ? {} : { transferList: asTransferList(transferList) };
      const call: RunnerInput = { file: task.file, name: task.export, input };
      let value: unknown;
      try {
        // Every task runs through the engine's runner, which hands task errors back as data; a task that declares
        // `moveResult` has its returned buffer moved by it.
        value = await pool.run(call, {
          filename: RUNNER_FILE,
          name: task.moveResult === true ? "runMoving" : "run",
          signal,
          ...transfer,
        });
      } catch (error) {
        // The pool itself failing (aborted, a crashed or terminated thread) is infrastructure, not task code; an abort
        // the caller asked for is theirs to read from the signal.
        if (signal.aborted) throw error;
        throw new InfrastructureError(error);
      }
      if (isFailed(value)) throw rebuild(value.taskError);
      return (isReturned(value) ? value.returned : value) as O;
    },
    async close() {
      await pool.close({ force: true });
    },
  };
}
