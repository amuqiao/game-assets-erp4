// The stock a schedule's condition counts (ADR-0017 §2 「库存条件怎么数」, M5 2A): the product's items not deleted (only
// those whose grade is exactly `grade` when given), items in albums included. A product with PENDING items, a
// deactivated product or a grade not in the ladder in effect is an error, never a stock of 0.
import type { Tx } from "@erp4/platform";
import type { StockQuery } from "../contract/index.ts";
import { type ItemsDeps, notImplemented } from "./deps.ts";

export async function countStock(_tx: Tx, _deps: ItemsDeps, _gameId: string, _query: StockQuery): Promise<number> {
  return notImplemented("2A");
}
