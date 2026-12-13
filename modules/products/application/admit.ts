// Confirming a plan entry (G13, ADR-0043 §5): the caller's precheck of the object action and the submission. The
// precheck takes the product's registration row FOR UPDATE first, so two confirmations of one entry serialise and the
// later one finds the first one's Job on the entry (409 PRODUCT_PLAN_STALE).
import { jobBody } from "@erp4/jobs";
import { AppError, type FieldError, jsonPointer, requireContext, type Tx } from "@erp4/platform";
import { PRODUCT_APPLY_JOB_TYPE } from "../contract/index.ts";
import { addedRequired, checkBackfill } from "./backfill.ts";
import { requireUnblocked } from "./blockers.ts";
import { type EntryView, entryOf, judgeTarget, type ProductsDeps, requireGame } from "./deps.ts";

export interface ApplyRequest {
  readonly plan_digest: string;
  readonly backfill?: Readonly<Record<string, unknown>> | undefined;
}

/** The values the confirmation gives, in their stored form; PRODUCT_BACKFILL_INVALID listing every problem. */
export function backfillOf(
  deps: Pick<ProductsDeps, "games" | "items">,
  gameId: string,
  entry: EntryView,
  given: Readonly<Record<string, unknown>> | undefined,
): Record<string, unknown> {
  const wanted = given ?? {};
  if (Object.keys(wanted).length === 0) return {};
  const specs =
    entry.kind === "DELETE"
      ? new Map()
      : new Map(judgeTarget(deps, gameId, entry, {}).attributes.map((a) => [a.name, a]));
  const { issues, values } = checkBackfill(specs, addedRequired(entry.changes), wanted);
  if (issues.length > 0) {
    const errors: FieldError[] = issues.map((i) => ({
      pointer: jsonPointer(["backfill", i.name]),
      code: i.code,
      message: i.message,
    }));
    throw new AppError("PRODUCT_BACKFILL_INVALID", {
      detail: issues.map((i) => `${i.name}：${i.message}`).join("；"),
      errors,
    });
  }
  return values;
}

export async function applyPrecheck(
  tx: Tx,
  deps: ProductsDeps,
  gameId: string,
  productId: string,
  body: ApplyRequest,
): Promise<void> {
  requireGame(deps, gameId);
  if ((await deps.games.lockForApply(tx, gameId, productId)) === null)
    throw new AppError("PRODUCT_NOT_PENDING", { detail: `${gameId}/${productId}` });
  const entry = await entryOf(tx, deps, gameId, productId);
  if (entry.digest !== body.plan_digest) throw new AppError("PRODUCT_PLAN_STALE", { detail: `${gameId}/${productId}` });
  if (entry.job_id !== null) {
    const running = await deps.jobs.readJob(tx, entry.job_id);
    if (running !== undefined && (running.state === "QUEUED" || running.state === "RUNNING"))
      throw new AppError("PRODUCT_PLAN_STALE", { detail: "已有一次确认在执行" });
  }
  backfillOf(deps, gameId, entry, body.backfill);
  await requireUnblocked(tx, deps, gameId, entry);
}

/** Submits `products.apply` as the object action of the product, in the caller's transaction. */
export async function submitApply(
  tx: Tx,
  deps: ProductsDeps,
  gameId: string,
  productId: string,
  input: { readonly body: ApplyRequest; readonly idempotencyKey: string | undefined },
): Promise<{ readonly job: ReturnType<typeof jobBody>; readonly replayed: boolean }> {
  const context = requireContext();
  if (context.source === undefined) throw new Error("A write request runs without a source");
  const admitted = await deps.jobs.admit(tx, {
    game_id: gameId,
    type: PRODUCT_APPLY_JOB_TYPE,
    params: {
      product_id: productId,
      plan_digest: input.body.plan_digest,
      ...(input.body.backfill === undefined ? {} : { backfill: input.body.backfill }),
    },
    source: context.source,
    request_id: context.request_id,
    target: { kind: "PRODUCT", id: productId, action: "apply" },
    via_object_action: true,
    precheck: (checkTx) => applyPrecheck(checkTx, deps, gameId, productId, input.body),
    ...(input.idempotencyKey === undefined ? {} : { idempotency_key: input.idempotencyKey }),
  });
  if (!admitted.replayed) await deps.games.markApplying(tx, gameId, productId, admitted.job.id);
  const view = await deps.jobs.readJob(tx, admitted.job.id);
  if (view === undefined) throw new Error(`Job ${admitted.job.id} vanished after admission`);
  return { job: jobBody(view), replayed: admitted.replayed };
}
