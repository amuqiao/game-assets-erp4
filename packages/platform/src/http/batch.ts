// Batches whose items succeed or fail on their own (ADR-0009 §4, ADR-0040 §1.2): `207 { results: [{ id, status,
// problem?, output? }] }`, one result per requested item in request order; at most 200 items (trash 100), more is
// 400 BATCH_LIMIT_EXCEEDED for the whole request.
import { z } from "zod";
import type { ItemOutcome } from "../db/savepoint.ts";
import { AppError } from "../errors/app-error.ts";
import { problemOf } from "../errors/problem.ts";
import type { ErrorRegistry } from "../errors/registry.ts";
import { ProblemSchema } from "./problem-schema.ts";

/** The largest batch (ADR-0040 §1.2); the trash batches take 100. */
export const BATCH_LIMIT = 200;
export const TRASH_BATCH_LIMIT = 100;

/**
 * The items of a batch request body: at least one. The upper bound is checked by `checkBatchLimit` in the handler, so
 * a request over it answers BATCH_LIMIT_EXCEEDED (a schema bound would answer INVALID_REQUEST).
 */
export function batchItems<T extends z.ZodType>(item: T, limit: number) {
  return z.array(item).min(1).describe(`1–${limit} 项；超出返回 400 BATCH_LIMIT_EXCEEDED`);
}

/** Refuses a batch over `limit` items (400 BATCH_LIMIT_EXCEEDED). */
export function checkBatchLimit(count: number, limit: number): void {
  if (count > limit) throw new AppError("BATCH_LIMIT_EXCEEDED", { detail: `${count} 项，上限 ${limit}` });
}

const resultBase = {
  id: z.string(),
  /** The HTTP status this item would have had on its own. */
  status: z.int32(),
  problem: ProblemSchema.optional(),
};

/** `BatchResult` without an output (every batch but restoring from the trash). */
export const BatchResult = z.strictObject({ results: z.array(z.strictObject(resultBase)) }).meta({ id: "BatchResult" });
export type BatchResult = z.output<typeof BatchResult>;

/** `BatchResult<O>`: each successful item may carry its endpoint's named output. */
export function batchResultOf<O extends z.ZodType>(output: O, id: string) {
  return z
    .strictObject({ results: z.array(z.strictObject({ ...resultBase, output: output.optional() })) })
    .meta({ id });
}

/** One result of a batch as the 207 body carries it. */
export interface BatchItemResult<O> {
  readonly id: string;
  readonly status: number;
  readonly problem?: z.output<typeof ProblemSchema>;
  readonly output?: O;
}

/**
 * The 207 results of a per-item batch (`eachInSavepoint` outcomes, in request order): a success answers `status` with
 * its output, a business failure its problem. Any other error is a bug, not an item's failure: it is thrown, so the
 * whole request fails (500) and the transaction rolls back.
 */
export function batchResults<O>(
  ids: readonly string[],
  outcomes: readonly ItemOutcome<O | undefined>[],
  options: { readonly errors: ErrorRegistry; readonly requestId: string; readonly status: number },
): BatchItemResult<O>[] {
  return outcomes.map((outcome, index) => {
    const id = ids[index] as string;
    if (outcome.ok)
      return outcome.value === undefined
        ? { id, status: options.status }
        : { id, status: options.status, output: outcome.value };
    if (!(outcome.error instanceof AppError)) throw outcome.error;
    const problem = problemOf(outcome.error, options.errors, options.requestId);
    return { id, status: problem.status, problem: problem as z.output<typeof ProblemSchema> };
  });
}
