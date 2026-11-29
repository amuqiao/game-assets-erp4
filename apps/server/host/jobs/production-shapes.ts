// What the platform adds to a game's production and batch types (ADR-0025 §1–§2, ADR-0040 §2.2): the reserved
// parameters `preference` and `target_grade`, and the fixed result shells. Assembly validates presets against these
// parameters and the engine runs production types with them, so the Job type list, submission and presets agree.
import { gradeRef, type ProductionJobDeclaration, z } from "@erp4/sdk";

/**
 * The parameters a production type accepts: the game's own, `preference` (one of the allowed preferences, default
 * from the declaration) when it declares preferences, and an optional `target_grade` of its product.
 */
export function productionParams(job: ProductionJobDeclaration): z.ZodObject {
  const [first, ...rest] = job.preferences?.allowed ?? [];
  const preference =
    first === undefined || job.preferences === undefined
      ? {}
      : { preference: z.enum([first, ...rest]).default(job.preferences.default) };
  return job.params.extend({ ...preference, target_grade: gradeRef(job.product).optional() });
}

/** A production type's result: its items in rank order (`matched` is null without `target_grade`). */
export const PRODUCTION_RESULT = z.strictObject({
  items: z.array(
    z.strictObject({
      item_id: z.string(),
      rank: z.int32(),
      recommended: z.boolean(),
      matched: z.boolean().nullable(),
    }),
  ),
});

/** A batch's result: one entry per planned child (`call_key = entry:<index>`). */
export const BATCH_RESULT = z.strictObject({
  entries: z.array(z.strictObject({ index: z.int32(), call_key: z.string(), job_id: z.string(), state: z.string() })),
});
