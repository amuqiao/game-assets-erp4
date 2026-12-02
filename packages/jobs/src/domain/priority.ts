// DBOS queue priority of an attempt (ADR-0015 §3): DBOS 5.7 dequeues every queue by `priority` ascending (0 first, up to
// 2^31 - 1), then by enqueue time. A Job's `priority` (1-9, default 5) is the major key, smaller first; within one
// level the children of the orchestration that started running first go first, so a batch's trees finish one after
// another instead of all slowing down together.

/** Room for the orchestration start order below the Job priority: 2^27 values per level, 9 levels fit 2^31. */
export const PRIORITY_STRIDE = 2 ** 27;

export function dbosPriority(jobPriority: number, parentRunSeq: number | null): number {
  if (!Number.isInteger(jobPriority) || jobPriority < 1 || jobPriority > 9)
    throw new Error(`Job priority ${jobPriority} is outside 1-9`);
  if (parentRunSeq !== null && (!Number.isSafeInteger(parentRunSeq) || parentRunSeq < 0))
    throw new Error(`orchestration run sequence ${parentRunSeq} is not a non-negative integer`);
  return (jobPriority - 1) * PRIORITY_STRIDE + (parentRunSeq === null ? 0 : parentRunSeq % PRIORITY_STRIDE);
}
