// The start-up product sync (ADR-0023 §2, ADR-0043 §1–§4), api process only: per game, under its lifecycle lock, the code's
// declarations against the registered effective ones. New products are registered and lossless differences taken in with
// a change record and an audit entry; renames, deletions and impactful differences are written to the game's plan, and
// their products frozen. The worker only checks that the effective declarations match its code (`assertSynced`).
import { type Audit, type Tx, withContext } from "@erp4/platform";
import type { GameDeclaration, ProductDeclaration } from "@erp4/sdk";
import type { ProductSyncReport } from "../contract/index.ts";
import { digestOf } from "../domain/digest.ts";
import type { Change } from "./diff.ts";
import { type DeclaredProduct, frozenIds, planGame } from "./plan.ts";
import type { NewChange, ProductRegistrations, StoredEntry, StoredPlan } from "./ports.ts";
import { productDeclarationView } from "./projection.ts";

export interface SyncDeps {
  readonly registrations: ProductRegistrations;
  readonly audit: Audit;
  readonly now: Date;
}

function declaredOf(product: ProductDeclaration, position: number): DeclaredProduct {
  return {
    id: product.id,
    position,
    view: productDeclarationView(product),
    formerly: product.formerly ?? [],
    attribute_formerly: Object.fromEntries(
      product.attributes.filter((a) => (a.formerly ?? []).length > 0).map((a) => [a.name, a.formerly ?? []]),
    ),
  };
}

export const declaredProducts = (game: GameDeclaration): DeclaredProduct[] =>
  game.products.map((product, position) => declaredOf(product, position));

/** Digest of what the code declares of a game (ADR-0043 §1, §2). */
export const codeDigest = (declared: readonly DeclaredProduct[]) => digestOf(declared.map((d) => d.view));

/** Brings one game's registrations and plan up to date. `recheck` adds user-asked rechecks (ADR-0043 §3). */
export async function syncGame(
  tx: Tx,
  deps: SyncDeps,
  game: GameDeclaration,
  recheck: readonly string[] = [],
): Promise<{ report: ProductSyncReport; plan: StoredPlan }> {
  const { registrations: repo } = deps;
  await repo.lock(tx, game.id);
  const declared = declaredProducts(game);
  const rows = await repo.listGame(tx, game.id);
  const previous = await repo.readPlan(tx, game.id);
  const rechecks = new Set([
    ...(previous?.entries ?? []).filter((e) => e.recheck).map((e) => e.product_id),
    ...recheck,
  ]);
  const plan = planGame({
    declared,
    registered: rows.map((r) => ({
      id: r.product_id,
      position: r.position,
      effective: r.declaration,
      renamed_from: r.renamed_from,
    })),
    rechecks,
  });

  const record = async (product_id: string, category: NewChange["category"], changes: readonly Change[]) => {
    await repo.addChange(
      tx,
      {
        game_id: game.id,
        product_id,
        category,
        changes: [...changes],
        items_affected: 0,
        items_trashed: 0,
        source: "STARTUP",
        job_id: null,
      },
      deps.now,
    );
    await withContext({ game_id: game.id }, () =>
      deps.audit.record(tx, {
        object: { kind: "PRODUCT", id: product_id, name: product_id },
        action: "PRODUCT_SYNC",
        after: { category, changes: changes.length },
      }),
    );
  };

  await repo.insert(
    tx,
    plan.register.map((d) => ({
      game_id: game.id,
      product_id: d.id,
      declaration: d.view,
      position: d.position,
      frozen: false,
      renamed_from: null,
    })),
    deps.now,
  );
  for (const d of plan.register) await record(d.id, "REGISTER", []);
  const rowOf = new Map(rows.map((r) => [r.product_id, r]));
  await repo.insert(
    tx,
    plan.registerRenamed.map(({ from, to }) => ({
      game_id: game.id,
      product_id: to.id,
      declaration: {
        ...(rowOf.get(from)?.declaration as NonNullable<ReturnType<typeof rowOf.get>>["declaration"]),
        id: to.id,
      },
      position: to.position,
      frozen: true,
      renamed_from: from,
    })),
    deps.now,
  );
  for (const { product, changes } of plan.adopt) {
    await repo.update(tx, game.id, product.id, { declaration: product.view, position: product.position });
    await record(product.id, "LOSSLESS", changes);
  }

  // What was counted or confirmed for an entry stays with it while its digest (what is decided) does not change.
  const entries: StoredEntry[] = plan.entries.map((e) => {
    const same = previous?.entries.find((p) => p.digest === e.digest);
    return { ...e, impact: same?.impact ?? null, job_id: same?.job_id ?? null };
  });
  const frozen = frozenIds(entries);
  const adopted = new Set(plan.adopt.map((a) => a.product.id));
  for (const d of declared) {
    const row = rowOf.get(d.id);
    if (row === undefined) continue;
    // Same meaning, other spelling (a member the normalized form gained, stored before as absent): take the code's
    // spelling, so the worker's digest check (`isSynced`) agrees with what the plan found. Not a change: no record.
    const respell = !frozen.has(d.id) && !adopted.has(d.id) && digestOf(row.declaration) !== digestOf(d.view);
    const patch = {
      ...(respell ? { declaration: d.view } : {}),
      ...(row.position === d.position ? {} : { position: d.position }),
      ...(row.frozen === frozen.has(d.id) ? {} : { frozen: frozen.has(d.id) }),
      ...(!frozen.has(d.id) && row.renamed_from !== null ? { renamed_from: null } : {}),
    };
    if (Object.keys(patch).length > 0) await repo.update(tx, game.id, d.id, patch);
  }
  for (const row of rows)
    if (!declared.some((d) => d.id === row.product_id) && row.frozen !== frozen.has(row.product_id))
      await repo.update(tx, game.id, row.product_id, { frozen: frozen.has(row.product_id) });

  const next: StoredPlan = { entries, code_digest: codeDigest(declared), computed_at: deps.now };
  await repo.writePlan(tx, game.id, next);
  const key = (id: string) => `${game.id}/${id}`;
  return {
    plan: next,
    report: {
      registered: [...plan.register.map((d) => d.id), ...plan.registerRenamed.map((r) => r.to.id)].map(key),
      adopted: plan.adopt.map((a) => key(a.product.id)),
      pending: entries.map((e) => key(e.product_id)),
    },
  };
}

export async function syncProducts(
  tx: Tx,
  deps: SyncDeps & { readonly games: readonly GameDeclaration[] },
): Promise<ProductSyncReport> {
  const report: { registered: string[]; adopted: string[]; pending: string[] } = {
    registered: [],
    adopted: [],
    pending: [],
  };
  for (const game of deps.games) {
    const done = await syncGame(tx, deps, game);
    report.registered.push(...done.report.registered);
    report.adopted.push(...done.report.adopted);
    report.pending.push(...done.report.pending);
  }
  return report;
}

/**
 * The worker's start-up check (ADR-0043 §2): the effective declarations of the products not frozen must be exactly
 * the code's; false means the api has not synced this code yet (or runs other code).
 */
export async function isSynced(
  tx: Tx,
  deps: Pick<SyncDeps, "registrations">,
  games: readonly GameDeclaration[],
): Promise<string[]> {
  const stale: string[] = [];
  for (const game of games) {
    const rows = await deps.registrations.listGame(tx, game.id);
    const frozen = new Set(rows.filter((r) => r.frozen).map((r) => r.product_id));
    const code = declaredProducts(game).filter((d) => !frozen.has(d.id));
    const stored = rows.filter((r) => !r.frozen);
    const byId = (list: readonly { id: string; view: unknown }[]) =>
      digestOf([...list].sort((a, b) => (a.id < b.id ? -1 : 1)));
    if (
      byId(code.map((d) => ({ id: d.id, view: d.view }))) !==
      byId(stored.map((r) => ({ id: r.product_id, view: r.declaration })))
    )
      stale.push(game.id);
  }
  return stale;
}
