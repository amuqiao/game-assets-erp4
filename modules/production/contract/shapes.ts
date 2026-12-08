// 平台给游戏生产类型与批量类型的固定结果外壳（ADR-0025 §1–§2，ADR-0040 §2.2）。保留参数 `preference`、`target_grade`
// 的构造函数在 `@erp4/sdk`（`productionParams`、`batchParams`），Job 夹具与引擎共用。
import { z } from "@erp4/sdk";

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
 * A batch's result: one entry per planned child (`call_key = entry:<index>`; a failed entry of a ranking batch keeps its
 * failure `code`, null otherwise), the selected items (in selection order, the same set as the batch's `job_outputs`, so
 * the frontend lists them with `items:search { id[] }`), the selected items that were deleted by the time the batch
 * committed (reused succeeded entries of a retry; not selected), and the items a ranking batch recommended, best first
 * (empty for other batches; the mark on the item is what counts, ADR-0015 §7).
 */
export const BATCH_RESULT = z.strictObject({
  entries: z.array(
    z.strictObject({
      index: z.int32(),
      call_key: z.string(),
      job_id: z.string(),
      state: z.string(),
      code: z.string().nullable(),
    }),
  ),
  selected: z.array(z.string()),
  unavailable: z.array(z.string()),
  recommended: z.array(z.string()),
});
