// A batch's plan (ADR-0015 §7, ADR-0025 §2): the game's pure `plan(params)` gives 1–50 entries; each entry gets the
// batch's platform parameters (`preference`, `target_grade`) and is parsed with the entry type's parameters. The parsed
// entries are frozen into the batch's basis at admission; execution submits exactly them.
import { AppError } from "@erp4/platform";
import { type BatchJobDeclaration, RESERVED_PARAM_KEYS, type z } from "@erp4/sdk";

export const PLAN_MIN = 1;
export const PLAN_MAX = 50;

const invalid = (message: string) =>
  new AppError("VALIDATION_FAILED", { errors: [{ pointer: "/params", code: "NOT_ALLOWED", message }] });

export function planEntries(
  batch: BatchJobDeclaration,
  entryParams: z.ZodObject,
  params: Readonly<Record<string, unknown>>,
): Record<string, unknown>[] {
  const entries = batch.plan(params as never);
  if (entries.length < PLAN_MIN || entries.length > PLAN_MAX)
    throw invalid(`计划有 ${entries.length} 条，须为 ${PLAN_MIN}–${PLAN_MAX} 条`);
  return entries.map((entry, index) => {
    const reserved = RESERVED_PARAM_KEYS.filter((key) => key in entry);
    if (reserved.length > 0) throw new Error(`Batch ${batch.type} plan entry ${index} sets platform keys ${reserved}`);
    const merged = {
      // A JSON round trip: the plan is frozen as JSON, so what is parsed now is what runs later.
      ...(JSON.parse(JSON.stringify(entry)) as Record<string, unknown>),
      ...(params.preference === undefined ? {} : { preference: params.preference }),
      ...(params.target_grade === undefined ? {} : { target_grade: params.target_grade }),
    };
    const parsed = entryParams.safeParse(merged);
    if (!parsed.success)
      throw invalid(
        `计划第 ${index + 1} 条不合 ${batch.entry_type} 的参数：${parsed.error.issues.map((i) => `${i.path.join(".") || "(根)"} ${i.message}`).join("；")}`,
      );
    return parsed.data as Record<string, unknown>;
  });
}
