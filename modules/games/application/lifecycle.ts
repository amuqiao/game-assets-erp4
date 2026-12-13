// The product lifecycle operations the games service offers (ADR-0043): reading and recomputing the plan, counting
// impact, the frozen check, and finishing a confirmed entry. The decision and the work are the products module's.
import {
  AppError,
  type Audit,
  type FrozenRegistry,
  type Page,
  type PageQuery,
  pageResult,
  requireContext,
  type Tx,
  withContext,
} from "@erp4/platform";
import type { GameDeclaration } from "@erp4/sdk";
import type {
  EffectiveDeclaration,
  ProductChangeRecordView,
  ProductImpact,
  ProductPlanView,
} from "../contract/index.ts";
import type { ProductRegistrations, StoredPlan } from "./ports.ts";
import { requireGame } from "./queries.ts";
import { codeDigest, declaredProducts, syncGame } from "./sync-products.ts";

export interface LifecycleDeps {
  readonly registry: FrozenRegistry;
  readonly registrations: ProductRegistrations;
  readonly audit: Audit;
}

const planView = (plan: StoredPlan | null): ProductPlanView => ({
  entries: (plan?.entries ?? []).map((e) => ({
    product_id: e.product_id,
    kind: e.kind,
    renamed_to: e.renamed_to,
    attribute_renames: e.attribute_renames.map((r) => ({ ...r })),
    recheck: e.recheck,
    changes: e.changes.map((c) => ({ ...c })),
    impact: e.impact,
    job_id: e.job_id,
    digest: e.digest,
  })),
  computed_at: plan === null ? null : plan.computed_at.toISOString(),
});

export async function readPlan(tx: Tx, deps: LifecycleDeps, gameId: string): Promise<ProductPlanView> {
  requireGame(deps.registry, gameId);
  return planView(await deps.registrations.readPlan(tx, gameId));
}

export async function recompute(
  tx: Tx,
  deps: LifecycleDeps,
  gameId: string,
  recheck: readonly string[],
): Promise<ProductPlanView> {
  const game = requireGame(deps.registry, gameId);
  const { plan } = await syncGame(
    tx,
    { registrations: deps.registrations, audit: deps.audit, now: new Date() },
    game,
    recheck,
  );
  return planView(plan);
}

export async function setImpact(
  tx: Tx,
  deps: LifecycleDeps,
  gameId: string,
  productId: string,
  impact: ProductImpact,
): Promise<void> {
  await deps.registrations.lock(tx, gameId);
  const plan = await deps.registrations.readPlan(tx, gameId);
  if (plan === null || !plan.entries.some((e) => e.product_id === productId))
    throw new AppError("PRODUCT_NOT_PENDING", { detail: `${gameId}/${productId}` });
  await deps.registrations.writePlan(tx, gameId, {
    ...plan,
    entries: plan.entries.map((e) => (e.product_id === productId ? { ...e, impact } : e)),
  });
}

/** Records the Job a confirmation started on its entry (taken at admission, under the game's lifecycle lock). */
export async function markApplying(
  tx: Tx,
  deps: LifecycleDeps,
  gameId: string,
  productId: string,
  jobId: string,
): Promise<void> {
  await deps.registrations.lock(tx, gameId);
  const plan = await deps.registrations.readPlan(tx, gameId);
  if (plan === null || !plan.entries.some((e) => e.product_id === productId))
    throw new AppError("PRODUCT_NOT_PENDING", { detail: `${gameId}/${productId}` });
  await deps.registrations.writePlan(tx, gameId, {
    ...plan,
    entries: plan.entries.map((e) => (e.product_id === productId ? { ...e, job_id: jobId } : e)),
  });
}

export async function lockProducts(
  tx: Tx,
  deps: Pick<LifecycleDeps, "registrations">,
  gameId: string,
  productIds: readonly string[],
): Promise<void> {
  for (const id of [...new Set(productIds)].sort()) {
    const row = await deps.registrations.lockRow(tx, gameId, id, "SHARE");
    if (row === null) throw new AppError("PRODUCT_NOT_FOUND", { detail: `${gameId}/${id}` });
    if (row.frozen) throw new AppError("PRODUCT_FROZEN", { detail: `${gameId}/${id}` });
  }
}

export async function lockForApply(
  tx: Tx,
  deps: Pick<LifecycleDeps, "registrations">,
  gameId: string,
  productId: string,
): Promise<{ effective: EffectiveDeclaration; frozen: boolean } | null> {
  const row = await deps.registrations.lockRow(tx, gameId, productId, "UPDATE");
  return row === null ? null : { effective: row.declaration, frozen: row.frozen };
}

/** The code's declaration of the product this entry ends in. */
function targetOf(game: GameDeclaration, entry: ProductPlanView["entries"][number]) {
  const id = entry.renamed_to ?? entry.product_id;
  const declared = declaredProducts(game).find((d) => d.id === id);
  if (declared === undefined)
    throw new Error(`Plan entry ${entry.product_id} ends in ${id}, which the code does not declare`);
  return declared;
}

export async function completeEntry(
  tx: Tx,
  deps: LifecycleDeps,
  gameId: string,
  entry: ProductPlanView["entries"][number],
  outcome: { readonly items_affected: number; readonly items_trashed: number },
): Promise<void> {
  const game = requireGame(deps.registry, gameId);
  await deps.registrations.lock(tx, gameId);
  const plan = await deps.registrations.readPlan(tx, gameId);
  const current = plan?.entries.find((e) => e.product_id === entry.product_id);
  if (plan === null || current === undefined)
    throw new AppError("PRODUCT_NOT_PENDING", { detail: `${gameId}/${entry.product_id}` });
  if (current.digest !== entry.digest)
    throw new AppError("PRODUCT_PLAN_STALE", { detail: `${gameId}/${entry.product_id}` });
  if (entry.kind === "DELETE") await deps.registrations.remove(tx, gameId, entry.product_id);
  else {
    const target = targetOf(game, entry);
    if (entry.renamed_to !== null) await deps.registrations.remove(tx, gameId, entry.product_id);
    await deps.registrations.update(tx, gameId, target.id, {
      declaration: target.view,
      position: target.position,
      frozen: false,
      renamed_from: null,
    });
  }
  const context = requireContext();
  if (context.source === undefined) throw new Error("A confirmed plan entry is applied with a request source");
  const now = new Date();
  await deps.registrations.addChange(
    tx,
    {
      game_id: gameId,
      product_id: entry.product_id,
      category: entry.kind,
      changes: entry.changes.map((c) => ({ ...c })),
      ...outcome,
      source: context.source,
      job_id: context.job_id ?? null,
    },
    now,
  );
  await withContext({ game_id: gameId }, () =>
    deps.audit.record(tx, {
      object: { kind: "PRODUCT", id: entry.product_id, name: entry.product_id },
      action: "PRODUCT_APPLY",
      before: { kind: entry.kind, renamed_to: entry.renamed_to },
      after: { ...outcome },
    }),
  );
  await deps.registrations.writePlan(tx, gameId, {
    entries: plan.entries.filter((e) => e.product_id !== entry.product_id),
    code_digest: codeDigest(declaredProducts(game)),
    computed_at: now,
  });
}

export async function listChanges(
  tx: Tx,
  deps: LifecycleDeps,
  gameId: string,
  productId: string,
  query: PageQuery,
): Promise<Page<ProductChangeRecordView>> {
  requireGame(deps.registry, gameId);
  const { items, total } = await deps.registrations.listChanges(tx, gameId, productId, query);
  return pageResult(items, total, query);
}
