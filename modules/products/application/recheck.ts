// Rechecking a product against the new code (G14, ADR-0043 §3): the code's functions (validation, measuring, ranking)
// changed, which no comparison shows; the user asks, and the product goes into the plan as an entry that touches its
// items, with the same confirmation as any other.

import type { ProductPlanView } from "@erp4/mod-games";
import { AppError, type Tx, withContext } from "@erp4/platform";
import { type ProductsDeps, requireGame } from "./deps.ts";
import { countImpact } from "./impact.ts";

export async function recheckProduct(
  tx: Tx,
  deps: ProductsDeps,
  gameId: string,
  productId: string,
): Promise<ProductPlanView> {
  requireGame(deps, gameId);
  if (deps.games.declaredProduct(gameId, productId) === undefined)
    throw new AppError("PRODUCT_NOT_FOUND", { detail: `${gameId}/${productId}` });
  const current = await deps.games.readPlan(tx, gameId);
  if (current.entries.some((e) => e.product_id === productId)) return current;
  await deps.games.recompute(tx, gameId, [productId]);
  await countImpact(tx, deps, gameId);
  await withContext({ game_id: gameId }, () =>
    deps.audit.record(tx, {
      object: { kind: "PRODUCT", id: productId, name: productId },
      action: "PRODUCT_RECHECK",
      before: {},
      after: { recheck: true },
    }),
  );
  return deps.games.readPlan(tx, gameId);
}
