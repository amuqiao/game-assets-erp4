// Executing a confirmed plan entry (ADR-0043 §5), as the `products.apply` Job. `executeApply` works outside any long
// transaction: it reads the product's items in pages, judges them (reading the original only when the code's functions
// changed or a new required `MEASURED` attribute needs a reading) and writes each judged page in its own transaction,
// so it can be run again after an interruption (migration is idempotent). `commitApply` is the success transaction:
// what must happen at once (cleanup of the deleted product's references, the rename's follow-up, the entry's end).
import type { LeafContext, SuccessOutput } from "@erp4/jobs";
import type { LifecycleBatchRow, LifecycleOutcome } from "@erp4/mod-items";
import { AppError, sha256Hex, type Tx } from "@erp4/platform";
import type { z } from "zod";
import type { ProductApplyResult } from "../contract/schemas.ts";
import { backfillOf } from "./admit.ts";
import { addedRequired, backfillFor } from "./backfill.ts";
import { producingTypes, requireUnblocked } from "./blockers.ts";
import { type EntryView, entryOf, judgeTarget, type ProductsDeps, requireGame, targetDeclaration } from "./deps.ts";

export interface ApplyParams {
  readonly product_id: string;
  readonly plan_digest: string;
  readonly backfill?: Readonly<Record<string, unknown>> | undefined;
}

export type ApplyResultValue = z.input<typeof ProductApplyResult>;

/** A page was changed by someone else while it was being written: the whole write is rolled back and judged again. */
class PageChanged extends Error {}

const MAX_PASSES = 5;

/** The plan's entry the Job was confirmed for, still the one it was (digest, and this Job the one that confirmed it). */
async function confirmedEntry(tx: Tx, deps: ProductsDeps, gameId: string, params: ApplyParams, jobId: string) {
  const entry = await entryOf(tx, deps, gameId, params.product_id);
  if (entry.digest !== params.plan_digest || entry.job_id !== jobId)
    throw new AppError("PRODUCT_PLAN_STALE", { detail: `${gameId}/${params.product_id}` });
  return entry;
}

/** What reading the originals is for: the code's functions changed (all MEASURED re-read), or new required MEASURED ones. */
function readingPlan(entry: EntryView): { validate: boolean; measure: readonly string[] } {
  const added = addedRequired(entry.changes)
    .filter((a) => a.source === "MEASURED")
    .map((a) => a.name);
  return { validate: entry.recheck, measure: added };
}

async function originalOf(deps: ProductsDeps, row: LifecycleBatchRow): Promise<Uint8Array> {
  const bytes = await deps.items.readBlob({
    sha256: row.content_sha256,
    size_bytes: row.content_size_bytes,
    media_type: row.media_type,
  });
  if (bytes === null || sha256Hex(bytes) !== row.content_sha256)
    throw new AppError("ITEM_CONTENT_MISSING", { detail: `件 ${row.id} 的原件已不在或与登记的摘要不符` });
  return bytes;
}

export async function executeApply(
  ctx: Pick<LeafContext<ApplyParams>, "job_id" | "guard" | "progress">,
  deps: ProductsDeps,
  gameId: string,
  params: ApplyParams,
): Promise<ApplyResultValue> {
  const { entry, declarationOnly } = await deps.database.transaction(async (tx) => {
    await ctx.guard(tx);
    const found = await confirmedEntry(tx, deps, gameId, params, ctx.job_id);
    const declarationOnly = await requireUnblocked(tx, deps, gameId, found);
    return { entry: found, declarationOnly };
  });
  if (entry.kind === "DELETE" || declarationOnly) return { kind: entry.kind, items_affected: 0, items_trashed: 0 };

  const game = requireGame(deps, gameId);
  const declaration = targetDeclaration(game, entry);
  if (declaration === undefined) throw new Error(`Plan entry ${entry.product_id} has no declaration to apply`);
  const backfill = backfillOf(deps, gameId, entry, params.backfill);
  const target = judgeTarget(deps, gameId, entry, {});
  const toProduct = entry.renamed_to ?? entry.product_id;
  const reading = readingPlan(entry);
  const needsOriginal = reading.validate || reading.measure.length > 0;
  const measuredNames = declaration.attributes.filter((a) => a.source === "MEASURED").map((a) => a.name);
  // A recheck reads every MEASURED attribute again; otherwise only the new required ones are read.
  const readNames = reading.validate ? measuredNames : reading.measure;

  const judge = async (rows: readonly LifecycleBatchRow[]): Promise<LifecycleOutcome[]> => {
    const outcomes: LifecycleOutcome[] = [];
    for (const row of rows) {
      const own = { ...target, backfill: backfillFor(backfill, row.id) };
      const attributes = deps.items.migrateAttributes(own, row.attributes);
      const extra: string[] = [];
      if (needsOriginal) {
        const bytes = await originalOf(deps, row);
        const given = Object.fromEntries(Object.entries(attributes).filter(([name]) => !measuredNames.includes(name)));
        const problems = reading.validate ? (declaration.validate_content?.(bytes, given as never) ?? []) : [];
        if (problems.length > 0) extra.push("CONTENT_INVALID");
        else {
          const read = declaration.measure_content?.(bytes) ?? {};
          const stray = Object.keys(read).filter((name) => !measuredNames.includes(name));
          if (stray.length > 0)
            throw new Error(`measure_content of ${declaration.id} read non-MEASURED attributes: ${stray.join(", ")}`);
          for (const name of readNames) if (Object.hasOwn(read, name)) attributes[name] = read[name];
        }
      }
      const codes = [...deps.items.judgeItem(own, row, attributes), ...extra];
      outcomes.push({ id: row.id, before: row.attributes, attributes, invalid: codes.length === 0 ? null : codes });
    }
    return outcomes;
  };

  const affected = new Set<string>();
  let trashed = 0;
  for (let after: string | null = null; ; ) {
    let next: string | null = null;
    for (let pass = 1; ; pass++) {
      const batch = await deps.database.transaction((tx) =>
        deps.items.readLifecycleBatch(tx, gameId, entry.product_id, after),
      );
      next = batch.next;
      const outcomes = await judge(batch.rows);
      const deleted = new Set(batch.rows.filter((r) => r.deleted).map((r) => r.id));
      try {
        const written = await deps.database.transaction(async (tx) => {
          await ctx.guard(tx);
          await deps.games.lockForApply(tx, gameId, entry.product_id);
          // Items before albums' rows (lock order); the write below locks the same rows again.
          await deps.items.lockLifecycleItems(
            tx,
            gameId,
            outcomes.map((o) => o.id),
          );
          await deps.albums.releaseItems(
            tx,
            gameId,
            outcomes.filter((o) => o.invalid !== null && !deleted.has(o.id)).map((o) => o.id),
            `产品 ${entry.product_id} 的变更使件不再合规`,
          );
          const result = await deps.items.writeLifecycleBatch(tx, gameId, {
            product_id: entry.product_id,
            to_product_id: toProduct,
            outcomes,
          });
          if (result.retry.length > 0) throw new PageChanged();
          return result;
        });
        for (const o of outcomes) affected.add(o.id);
        trashed += written.trashed;
        break;
      } catch (error) {
        if (!(error instanceof PageChanged)) throw error;
        if (pass >= MAX_PASSES) throw new Error(`Items of ${entry.product_id} kept changing while applying`);
      }
    }
    await ctx.progress(affected.size, Math.max(affected.size, entry.impact?.items ?? 0));
    if (next === null) break;
    after = next;
  }
  return { kind: entry.kind, items_affected: affected.size, items_trashed: trashed };
}

export async function commitApply(
  tx: Tx,
  deps: ProductsDeps,
  gameId: string,
  params: ApplyParams,
  jobId: string,
  executed: ApplyResultValue,
): Promise<SuccessOutput<ApplyResultValue>> {
  const entry = await confirmedEntry(tx, deps, gameId, params, jobId);
  await deps.games.lockForApply(tx, gameId, entry.product_id);
  await requireUnblocked(tx, deps, gameId, entry);
  let outcome = { items_affected: executed.items_affected, items_trashed: executed.items_trashed };
  if (entry.kind === "DELETE") {
    // Items before albums' rows (lock order): all of the product's items, then the cells they sit in go.
    for (let after: string | null = null; ; ) {
      const batch = await deps.items.readLifecycleBatch(tx, gameId, entry.product_id, after);
      await deps.items.lockLifecycleItems(
        tx,
        gameId,
        batch.rows.map((r) => r.id),
      );
      if (batch.next === null) break;
      after = batch.next;
    }
    await deps.albums.removeProduct(tx, gameId, entry.product_id);
    await deps.schedules.pauseForProduct(tx, gameId, {
      id: entry.product_id,
      job_types: producingTypes(deps, gameId, [entry.product_id]),
    });
    const { deleted } = await deps.items.deleteProduct(tx, gameId, entry.product_id);
    outcome = { items_affected: deleted, items_trashed: 0 };
  } else {
    const to = entry.renamed_to ?? entry.product_id;
    if (entry.kind === "RENAME")
      await deps.items.followRename(tx, gameId, {
        from: entry.product_id,
        to,
        attribute_renames: entry.attribute_renames,
      });
    if (entry.renamed_to !== null) {
      await deps.albums.renameProduct(tx, gameId, { from: entry.product_id, to });
      await deps.schedules.renameProduct(tx, gameId, { from: entry.product_id, to });
    }
    await deps.items.regradeProduct(tx, gameId, to);
  }
  await deps.games.completeEntry(tx, gameId, entry, outcome);
  return { result: { kind: entry.kind, ...outcome } };
}
