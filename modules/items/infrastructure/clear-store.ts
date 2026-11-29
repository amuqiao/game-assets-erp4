// The store of the dev command `erp4 dev clear-items` (D1; M5 2E) over `items.items`. Deleting a row takes its own
// source links (`item_sources_item` cascades); links naming it as a source stay (ADR-0024), as a purge leaves them.
import { connOf } from "@erp4/platform/connection";
import { sql } from "drizzle-orm";
import type { ItemClearStore } from "../application/clear-ports.ts";
import { arrayOf } from "./sql/conditions.ts";

export function itemClearStore(): ItemClearStore {
  return {
    async productItemIds(tx, gameId, productId) {
      const result = await connOf(tx).db.execute(
        sql`SELECT i.id FROM items.items i WHERE i.game_id = ${gameId} AND i.product_id = ${productId} ORDER BY i.id`,
      );
      return (result.rows as { id: string }[]).map((r) => r.id);
    },

    async removeAll(tx, ids) {
      if (ids.length === 0) return 0;
      const result = await connOf(tx).db.execute(sql`DELETE FROM items.items WHERE id = ANY(${arrayOf(ids, "uuid")})`);
      return result.rowCount ?? 0;
    },
  };
}
