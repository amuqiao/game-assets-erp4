// Start-up product sync (ADR-0023 §2): new products are registered, declared ones refreshed (and reactivated when
// they come back), missing ones deactivated. Data stays; a deactivated product only stops taking new items.
import type { Tx } from "@erp4/platform";
import type { GameDeclaration } from "@erp4/sdk";
import type { ProductSyncReport } from "../contract/index.ts";
import { registrationKey, syncPlan } from "../domain/sync-plan.ts";
import type { ProductRegistrations } from "./ports.ts";
import { productDeclarationView } from "./projection.ts";

export async function syncProducts(
  tx: Tx,
  deps: {
    readonly games: readonly GameDeclaration[];
    readonly registrations: ProductRegistrations;
    readonly now: Date;
  },
): Promise<ProductSyncReport> {
  await deps.registrations.lock(tx);
  const declared = deps.games.flatMap((game) =>
    game.products.map((product, position) => ({
      game_id: game.id,
      product_id: product.id,
      position,
      declaration: productDeclarationView(product),
    })),
  );
  const plan = syncPlan(declared, await deps.registrations.listAll(tx));
  if (plan.register.length > 0) await deps.registrations.insert(tx, plan.register, deps.now);
  if (plan.refresh.length > 0) await deps.registrations.refresh(tx, plan.refresh);
  if (plan.deactivate.length > 0) await deps.registrations.deactivate(tx, plan.deactivate, deps.now);
  return {
    registered: plan.register.map(registrationKey),
    reactivated: plan.refresh.filter((p) => p.reactivate).map(registrationKey),
    deactivated: plan.deactivate.map(registrationKey),
  };
}
