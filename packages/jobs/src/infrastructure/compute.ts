// The CPU thread pool behind `ctx.compute` (ADR-0015 §8): piscina, one pool per worker process. A task names the
// module file and export the thread loads; aborting the signal terminates the thread and piscina replaces it.
import type { ComputeTask } from "@erp4/sdk";
import { Piscina } from "piscina";

export interface ComputePool {
  run<I, O>(task: ComputeTask<I, O>, input: I, signal: AbortSignal): Promise<O>;
  close(): Promise<void>;
}

export function createComputePool(threads: number): ComputePool {
  const pool = new Piscina({ minThreads: 0, maxThreads: threads, idleTimeout: 30_000 });
  return {
    async run<I, O>(task: ComputeTask<I, O>, input: I, signal: AbortSignal): Promise<O> {
      return (await pool.run(input, { filename: task.file, name: task.export, signal })) as O;
    },
    async close() {
      await pool.close({ force: true });
    },
  };
}
