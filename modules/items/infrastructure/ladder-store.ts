// The ladder store over `items.grade_ladders`: one row per product, read under FOR SHARE by creations and FOR UPDATE by
// the start-up regrade (and the M5 save), so a creation never commits with rules being replaced.
import type { Tx } from "@erp4/platform";
import { connOf } from "@erp4/platform/connection";
import { and, eq, sql } from "drizzle-orm";
import type { LadderRow, LadderStore } from "../application/ports.ts";
import { gradeLadders } from "./tables.ts";

type Stored = typeof gradeLadders.$inferSelect;

const rowOf = (row: Stored): LadderRow => ({
  game_id: row.game_id,
  product_id: row.product_id,
  source: row.source as LadderRow["source"],
  grades: row.grades as LadderRow["grades"],
  digest: row.digest,
  revision: row.revision,
});

async function select(tx: Tx, gameId: string, productId: string, lock: "share" | "update" | null) {
  const query = connOf(tx)
    .db.select()
    .from(gradeLadders)
    .where(and(eq(gradeLadders.game_id, gameId), eq(gradeLadders.product_id, productId)));
  const [row] = lock === null ? await query : await query.for(lock);
  return row === undefined ? undefined : rowOf(row);
}

export function ladderStore(): LadderStore {
  return {
    async insertMissing(tx, wanted) {
      if (wanted.length === 0) return [];
      const created = await connOf(tx)
        .db.insert(gradeLadders)
        .values(wanted.map((row) => ({ ...row, grades: row.grades, code_digest: row.digest, revision: 0 })))
        .onConflictDoNothing()
        .returning();
      return created.map(rowOf);
    },
    read: (tx, gameId, productId) => select(tx, gameId, productId, null),
    lockShare: (tx, gameId, productId) => select(tx, gameId, productId, "share"),
    lockUpdate: (tx, gameId, productId) => select(tx, gameId, productId, "update"),
    async rewrite(tx, row) {
      await connOf(tx)
        .db.update(gradeLadders)
        .set({
          source: row.source,
          grades: row.grades,
          digest: row.digest,
          // Only start-up rewrites rows here, always with the code default (M5 2C adds runtime saves).
          code_digest: row.digest,
          revision: sql`${gradeLadders.revision} + 1`,
        })
        .where(and(eq(gradeLadders.game_id, row.game_id), eq(gradeLadders.product_id, row.product_id)));
    },
  };
}
