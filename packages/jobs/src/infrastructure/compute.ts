// The CPU thread pool behind `ctx.compute` (ADR-0015 §8): piscina, one pool per worker process. A task names the
// module file and export the thread loads; aborting the signal terminates the thread and piscina replaces it. A task's
// `transfer` lists the input buffers handed to the thread as piscina's `transferList` (moved, not copied; ADR-0014 §4);
// the task file returns large buffers with `Piscina.move` so they come back the same way.
import type { ComputeTask } from "@erp4/sdk";
import { Piscina } from "piscina";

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

export function createComputePool(threads: number): ComputePool {
  const pool = new Piscina({ minThreads: 0, maxThreads: threads, idleTimeout: 30_000 });
  return {
    async run<I, O>(task: ComputeTask<I, O>, input: I, signal: AbortSignal): Promise<O> {
      const transferList = task.transfer?.(input);
      return (await pool.run(input, {
        filename: task.file,
        name: task.export,
        signal,
        ...(transferList === undefined ? {} : { transferList: asTransferList(transferList) }),
      })) as O;
    },
    async close() {
      await pool.close({ force: true });
    },
  };
}
