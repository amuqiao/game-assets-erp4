// Admission checks of production and batch Jobs (ADR-0014 §3, ADR-0025 §1, ADR-0015 §7), run by the engine as the
// types' admission hook in the admitting transaction: referenced items exist, belong to the right product and are alive
// (locked FOR SHARE until the transaction ends, against a concurrent deletion); the target grade exists in the
// product's current ladder, whose snapshot is frozen into the basis (a child reuses the one its batch froze).
import type { InputRef } from "@erp4/jobs";
import type { GradeLadderSnapshot } from "@erp4/mod-items";
import { AppError, type FieldError, type Tx } from "@erp4/platform";
import type { GameDeclaration } from "@erp4/sdk";
import type { FoundRef } from "../domain/refs.ts";
import { GRADE_LADDER, type ProductionDeps } from "./ports.ts";

/** The product must still be declared by the game (a production cannot make items of a deactivated product). */
export function requireProduct(game: GameDeclaration, productId: string): void {
  if (!game.products.some((p) => p.id === productId))
    throw new AppError("PRODUCT_DEACTIVATED", { detail: `${game.id}/${productId}` });
}

/**
 * Checks and locks the item references (`kind = ITEM`); returns them as inputs bound under their top-level key.
 * Pointers of field errors are `pointerOf(ref)`.
 */
export async function lockItemRefs(
  tx: Tx,
  deps: ProductionDeps,
  gameId: string,
  refs: readonly FoundRef[],
  pointerOf: (ref: FoundRef) => string,
): Promise<InputRef[]> {
  const items = refs.filter((r) => r.kind === "ITEM");
  if (items.length === 0) return [];
  const ids = [...new Set(items.map((r) => r.id))];
  const facts = new Map((await deps.items.facts(tx, gameId, ids)).map((f) => [f.id, f]));
  const errors: FieldError[] = [];
  for (const ref of items) {
    const fact = facts.get(ref.id);
    if (fact === undefined)
      errors.push({ pointer: pointerOf(ref), code: "REF_NOT_FOUND", message: `件 ${ref.id} 不存在` });
    else if (ref.product !== null && fact.product_id !== ref.product)
      errors.push({
        pointer: pointerOf(ref),
        code: "REF_PRODUCT_MISMATCH",
        message: `件 ${ref.id} 属于产品 ${fact.product_id}，这里要 ${ref.product}`,
      });
  }
  if (errors.length > 0) throw new AppError("VALIDATION_FAILED", { errors });
  const deleted = ids.filter((id) => facts.get(id)?.deleted_at !== null);
  if (deleted.length > 0) throw new AppError("ITEM_DELETED", { detail: deleted.join(", ") });
  const alive = new Set((await deps.items.lockAlive(tx, gameId, ids)).map((a) => a.id));
  // Deleted between reading and locking (the deletion committed while we waited for the row).
  const gone = ids.filter((id) => !alive.has(id));
  if (gone.length > 0) throw new AppError("ITEM_DELETED", { detail: gone.join(", ") });
  return items.map((r) => ({ role: r.key, ref_kind: "ITEM", ref_id: r.id }));
}

/**
 * The ladder snapshot `target_grade` is judged with: the one a parent (batch) froze for the same product, or the
 * product's rules in effect now; the target must be one of its grades.
 */
export async function freezeGrade(
  tx: Tx,
  deps: ProductionDeps,
  gameId: string,
  productId: string,
  target: string,
  inherited: Readonly<Record<string, unknown>> | null,
  pointer: string,
): Promise<GradeLadderSnapshot> {
  const parent = inherited?.[GRADE_LADDER] as GradeLadderSnapshot | undefined;
  const snapshot =
    parent !== undefined && parent.product_id === productId && parent.game_id === gameId
      ? parent
      : await deps.items.gradeLadderSnapshot(tx, gameId, productId);
  if (!snapshot.grades.some((g) => g.id === target))
    throw new AppError("VALIDATION_FAILED", {
      errors: [{ pointer, code: "REF_NOT_FOUND", message: `产品 ${productId} 没有档位 ${target}` }],
    });
  return snapshot;
}
