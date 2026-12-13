// The `products.apply` Job type (ADR-0043 §5): one confirmed plan entry applied. A leaf on a queue of its own with one
// Job at a time across the platform (two products' judging and writing do not compete; a confirmation waits its turn).
// Parameters are the path's product plus the confirmation; admission is the object action's precheck (admit.ts).
import { defineJob, defineQueue } from "@erp4/jobs";
import { z } from "zod";
import { type ApplyParams, commitApply, executeApply } from "../application/apply.ts";
import type { ProductsDeps } from "../application/deps.ts";
import { PRODUCT_APPLY_JOB_TYPE } from "../contract/index.ts";
import { ProductApplyResult } from "../contract/schemas.ts";

export const APPLY_QUEUE = defineQueue({ name: "products.apply", globalConcurrency: 1 });

const ApplyJobParams = z.strictObject({
  product_id: z.string().meta({ title: "产品" }),
  plan_digest: z.string().meta({ title: "计划摘要" }),
  backfill: z.record(z.string(), z.unknown()).optional().meta({ title: "回填值" }),
});

const APPLY_CODES = [
  "PRODUCT_APPLY_BLOCKED",
  "PRODUCT_PLAN_STALE",
  "PRODUCT_NOT_PENDING",
  "PRODUCT_BACKFILL_INVALID",
  "ITEM_CONTENT_MISSING",
  "ITEM_HAS_HOLDERS",
];

function gameOf(gameId: string | null): string {
  if (gameId === null) throw new Error("A products.apply Job was admitted without a game");
  return gameId;
}

export function productsJobTypes(deps: ProductsDeps) {
  const apply = defineJob({
    type: PRODUCT_APPLY_JOB_TYPE,
    title: "确认产品变更",
    description: "执行计划里一条已确认的产品变更：不合规的件进回收站，改名与删除迁移或清理全部引用",
    visibility: "PUBLIC",
    kind: "OBJECT_ACTION",
    execution: "LEAF",
    params: ApplyJobParams,
    result: ProductApplyResult,
    errors: APPLY_CODES,
    queue: APPLY_QUEUE.name,
    execute: (ctx, params) => executeApply(ctx, deps, gameOf(ctx.game_id), params as ApplyParams),
    commit: (tx, success) =>
      commitApply(tx, deps, gameOf(success.game_id), success.params as ApplyParams, success.job_id, success.result),
  });
  return { types: [apply], queues: [APPLY_QUEUE] };
}
