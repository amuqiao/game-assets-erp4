// Confirming a plan entry (G13, ADR-0043 §5): the caller's precheck of the object action and the submission. The
// precheck takes the product's registration row FOR UPDATE first, so two confirmations of one entry serialise and the
// later one finds the first one's Job on the entry (409 PRODUCT_PLAN_STALE).
import { jobBody } from "@erp4/jobs";
import { AppError, type FieldError, jsonPointer, requireContext, type Tx } from "@erp4/platform";
import { PRODUCT_APPLY_JOB_TYPE } from "../contract/index.ts";
import { addedRequired, backfillFor, checkBackfill, NO_BACKFILL, type ParsedBackfill } from "./backfill.ts";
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
): ParsedBackfill {
  const wanted = given ?? {};
  if (Object.keys(wanted).length === 0) return NO_BACKFILL;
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

/**
 * A per-item map must cover every item that lacks the attribute (deleted ones too, they must be able to come back):
 * PRODUCT_BACKFILL_INVALID naming the items it misses.
 */
export async function requireCovered(
  tx: Tx,
  deps: Pick<ProductsDeps, "games" | "items">,
  gameId: string,
  entry: EntryView,
  parsed: ParsedBackfill,
): Promise<void> {
  const mapped = Object.keys(parsed.per_item);
  if (mapped.length === 0) return;
  const target = judgeTarget(deps, gameId, entry, {});
  const missing = new Map<string, string[]>();
  for (let after: string | null = null; ; ) {
    const batch = await deps.items.readLifecycleBatch(tx, gameId, entry.product_id, after);
    for (const row of batch.rows) {
      const attributes = deps.items.migrateAttributes(
        { ...target, backfill: backfillFor(parsed, row.id) },
        row.attributes,
      );
      const bare = deps.items.migrateAttributes(target, row.attributes);
      for (const name of mapped)
        if (!Object.hasOwn(bare, name) && !Object.hasOwn(attributes, name)) {
          const ids = missing.get(name) ?? [];
          ids.push(row.id);
          missing.set(name, ids);
        }
    }
    if (batch.next === null) break;
    after = batch.next;
  }
  if (missing.size === 0) return;
  const errors: FieldError[] = [...missing].flatMap(([name, ids]) =>
    ids.slice(0, 20).map((id) => ({
      pointer: jsonPointer(["backfill", name, id]),
      code: "REQUIRED" as FieldError["code"],
      message: "按件回填缺这一件",
    })),
  );
  throw new AppError("PRODUCT_BACKFILL_INVALID", {
    detail: [...missing]
      .map(([name, ids]) => `${name} 缺 ${ids.length} 件（如 ${ids.slice(0, 3).join("、")}）`)
      .join("；"),
    errors,
  });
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
  await requireCovered(tx, deps, gameId, entry, backfillOf(deps, gameId, entry, body.backfill));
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
