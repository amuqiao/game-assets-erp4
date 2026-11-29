// Level search (ADR-0030, ADR-0028 §2): candidates are generated from consecutive seeds in fixed batches, evaluated on
// the thread pool, merged by index, and the search stops at a batch boundary once enough candidates meet the row. The
// stop is decided on the merged, index-ordered list, so the number of batches in flight (`parallel`) changes only how
// fast the answer comes, never the answer.
import { type ComputeTask, defineComputeTask } from "@erp4/sdk";
import type { BatchInput, BatchOutput, EvaluatedCandidate } from "./search-task.ts";

export const BATCH_SIZE = 4;

export const evaluateBatchTask = defineComputeTask<BatchInput, BatchOutput>({
  id: "bead-bus.evaluate_batch",
  file: new URL("./search-task.ts", import.meta.url).href,
  export: "evaluateBatch",
});

export interface SearchRequest {
  readonly grid: readonly string[];
  readonly rowKey: string;
  readonly baseSeed: number;
  /** Candidates to evaluate at most (a multiple of the batch size is not required). */
  readonly budget: number;
  /** Stop once this many candidates meeting the row have been found. */
  readonly want: number;
  /** Batches evaluated at the same time (1 = one after the other). */
  readonly parallel: number;
}

export type RunCompute = (task: ComputeTask<BatchInput, BatchOutput>, input: BatchInput) => Promise<BatchOutput>;

/** The evaluated candidates the search keeps, in index order. */
export async function searchLevels(
  run: RunCompute,
  request: SearchRequest,
  onWave?: (evaluated: number, budget: number) => Promise<void>,
): Promise<EvaluatedCandidate[]> {
  const batches = Math.ceil(request.budget / BATCH_SIZE);
  const done: EvaluatedCandidate[][] = [];
  let meeting = 0;
  while (done.length < batches) {
    const wave = Array.from({ length: Math.min(request.parallel, batches - done.length) }, (_, i) => {
      const from = (done.length + i) * BATCH_SIZE;
      const count = Math.min(BATCH_SIZE, request.budget - from);
      return run(evaluateBatchTask, {
        grid: request.grid,
        rowKey: request.rowKey,
        baseSeed: request.baseSeed,
        from,
        count,
      });
    });
    // Batches are taken in index order; the ones past the stopping batch are computed ahead and dropped.
    for (const output of await Promise.all(wave)) {
      done.push([...output.candidates]);
    }
    await onWave?.(Math.min(done.length * BATCH_SIZE, request.budget), request.budget);
    let kept = 0;
    meeting = 0;
    for (const batch of done) {
      kept += 1;
      meeting += batch.filter((c) => c.meets).length;
      if (meeting >= request.want) return done.slice(0, kept).flat();
    }
  }
  return done.flat();
}
