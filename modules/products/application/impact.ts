// Counting what a plan entry would touch (ADR-0043 §1): the items of the registered product, and by attributes, media and
// sources alone those that no longer fit the code's declaration (what needs the content is read when applying). The api
// does it after syncing and on a recheck; reading the plan never does.
import type { PlanEntryView } from "@erp4/mod-games";
import type { Tx } from "@erp4/platform";
import { judgeTarget, type ProductsDeps } from "./deps.ts";

export async function countEntry(
  tx: Tx,
  deps: Pick<ProductsDeps, "games" | "items">,
  gameId: string,
  entry: PlanEntryView,
) {
  const target = entry.kind === "DELETE" ? null : judgeTarget(deps, gameId, entry, {});
  const audit = await deps.items.auditProduct(tx, gameId, entry.product_id, target);
  return { ...audit, samples: audit.samples.map((s) => ({ item_id: s.item_id, codes: [...s.codes] })) };
}

/** Counts the entries of the game's plan nobody counted yet and stores the counts on them. */
export async function countImpact(tx: Tx, deps: Pick<ProductsDeps, "games" | "items">, gameId: string): Promise<void> {
  const { entries } = await deps.games.readPlan(tx, gameId);
  for (const entry of entries) {
    if (entry.impact !== null) continue;
    await deps.games.setImpact(tx, gameId, entry.product_id, await countEntry(tx, deps, gameId, entry));
  }
}
