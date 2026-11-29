// What the platform adds to a game's production and batch types (ADR-0025 §1–§2, ADR-0040 §2.2): the reserved
// parameters `preference` and `target_grade`, and the fixed result shells. Assembly validates presets against these
// parameters and the engine runs the types with them, so the Job type list, submission and presets agree. Pure schema
// builders (no IO), shared with the host's assembly checks.
import { gradeRef, type ProductionJobDeclaration, z } from "@erp4/sdk";

/** The platform's `preference` parameter of a type that declares preferences (default from the declaration). */
function preferenceParam(job: ProductionJobDeclaration): Record<string, z.ZodType> {
  const [first, ...rest] = job.preferences?.allowed ?? [];
  return first === undefined || job.preferences === undefined
    ? {}
    : { preference: z.enum([first, ...rest]).default(job.preferences.default) };
}

/**
 * The parameters a production type accepts: the game's own, `preference` (one of the allowed preferences, default
 * from the declaration) when it declares preferences, and an optional `target_grade` of its product.
 */
export function productionParams(job: ProductionJobDeclaration): z.ZodObject {
  return job.params.extend({ ...preferenceParam(job), target_grade: gradeRef(job.product).optional() });
}

/**
 * The parameters a batch accepts: the game's own, and the entry type's platform parameters handed to every entry —
 * `preference` when the entry type declares preferences, `target_grade` of its product (required with
 * `select: MATCHED`, ADR-0015 §7).
 */
export function batchParams(
  batch: { readonly params: z.ZodObject; readonly select: "ALL" | "MATCHED" },
  entry: ProductionJobDeclaration,
): z.ZodObject {
  const target = gradeRef(entry.product);
  return batch.params.extend({
    ...preferenceParam(entry),
    target_grade: batch.select === "MATCHED" ? target : target.optional(),
  });
}

/** One produced item in a production result, in rank order (`matched` is null without `target_grade`). */
export const ProducedItemResult = z.strictObject({
  item_id: z.string(),
  rank: z.int32(),
  recommended: z.boolean(),
  matched: z.boolean().nullable(),
});

/** A production type's result: its items in rank order. */
export const PRODUCTION_RESULT = z.strictObject({ items: z.array(ProducedItemResult) });

/**
 * A batch's result: one entry per planned child (`call_key = entry:<index>`), the selected items (in selection order,
 * the same set as the batch's `job_outputs`, so the frontend lists them with `items:search { id[] }`), and the selected
 * items that were deleted by the time the batch committed (reused succeeded entries of a retry; not selected,
 * ADR-0015 §7).
 */
export const BATCH_RESULT = z.strictObject({
  entries: z.array(z.strictObject({ index: z.int32(), call_key: z.string(), job_id: z.string(), state: z.string() })),
  selected: z.array(z.string()),
  unavailable: z.array(z.string()),
});
