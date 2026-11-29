// The ladder store over `items.grade_ladders` and `items.grade_tombstones`: one row per product, read under FOR SHARE
// by creations and purges and FOR UPDATE by the start-up regrade and runtime saves (ADR-0023 §4), so a creation never
// commits with rules being replaced. The preview judges the product's items with the grading compiler in one
// statement and writes nothing.
import type { Tx } from "@erp4/platform";
import { connOf } from "@erp4/platform/connection";
import { and, asc, count, eq, inArray, type SQL, sql } from "drizzle-orm";
import type { CodeLadder, LadderRow, LadderStore } from "../application/ports.ts";
import { gradedItems } from "./sql/conditions.ts";
import { withoutJit } from "./sql/jit.ts";
import { gradeLadders, gradeTombstones } from "./tables.ts";

type Stored = typeof gradeLadders.$inferSelect;

const rowOf = (row: Stored): LadderRow => ({
  game_id: row.game_id,
  product_id: row.product_id,
  source: row.source as LadderRow["source"],
  grades: row.grades as LadderRow["grades"],
  digest: row.digest,
  code_digest: row.code_digest,
  invalid: row.invalid,
  revision: row.revision,
  updated_at: row.updated_at,
});

const keyOf = (gameId: string, productId: string) =>
  and(eq(gradeLadders.game_id, gameId), eq(gradeLadders.product_id, productId));

async function select(tx: Tx, gameId: string, productId: string, lock: "share" | "update" | null) {
  const query = connOf(tx).db.select().from(gradeLadders).where(keyOf(gameId, productId));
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
      return created.map(
        (row): CodeLadder => ({
          game_id: row.game_id,
          product_id: row.product_id,
          source: row.source as CodeLadder["source"],
          grades: row.grades as CodeLadder["grades"],
          digest: row.digest,
        }),
      );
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
          code_digest: row.digest,
          invalid: false,
          revision: sql`${gradeLadders.revision} + 1`,
        })
        .where(keyOf(row.game_id, row.product_id));
    },
    async syncRuntime(tx, gameId, productId, state) {
      const updated = await connOf(tx)
        .db.update(gradeLadders)
        .set({ code_digest: state.code_digest, invalid: state.invalid, revision: sql`${gradeLadders.revision} + 1` })
        .where(and(keyOf(gameId, productId), eq(gradeLadders.source, "RUNTIME")))
        .returning({ product_id: gradeLadders.product_id });
      if (updated.length !== 1) throw new Error(`No runtime grade ladder row for ${gameId}/${productId}`);
    },
    async write(tx, row) {
      const [written] = await connOf(tx)
        .db.update(gradeLadders)
        .set({
          source: row.source,
          grades: row.grades,
          digest: row.digest,
          invalid: false,
          revision: sql`${gradeLadders.revision} + 1`,
          updated_at: sql`now()`,
        })
        .where(keyOf(row.game_id, row.product_id))
        .returning();
      if (written === undefined) throw new Error(`No grade ladder row for ${row.game_id}/${row.product_id}`);
      return rowOf(written);
    },
    async list(tx, filter) {
      const { db } = connOf(tx);
      const parts: SQL[] = [eq(gradeLadders.game_id, filter.game_id)];
      if (filter.product_ids !== undefined) parts.push(inArray(gradeLadders.product_id, [...filter.product_ids]));
      if (filter.sources !== undefined) parts.push(inArray(gradeLadders.source, [...filter.sources]));
      const where = and(...parts);
      const rows = await db
        .select()
        .from(gradeLadders)
        .where(where)
        .orderBy(asc(gradeLadders.product_id))
        .limit(filter.limit)
        .offset(filter.offset);
      const [total] = await db.select({ n: count() }).from(gradeLadders).where(where);
      return { rows: rows.map(rowOf), total: total?.n ?? 0 };
    },
    async tombstones(tx, gameId, productIds) {
      if (productIds.length === 0) return new Map();
      const found = await connOf(tx)
        .db.select({ product_id: gradeTombstones.product_id, grade_id: gradeTombstones.grade_id })
        .from(gradeTombstones)
        .where(and(eq(gradeTombstones.game_id, gameId), inArray(gradeTombstones.product_id, [...productIds])))
        .orderBy(asc(gradeTombstones.product_id), asc(gradeTombstones.grade_id));
      const byProduct = new Map<string, string[]>();
      for (const row of found) byProduct.set(row.product_id, [...(byProduct.get(row.product_id) ?? []), row.grade_id]);
      return byProduct;
    },
    async bury(tx, gameId, productId, gradeIds) {
      if (gradeIds.length === 0) return;
      await connOf(tx)
        .db.insert(gradeTombstones)
        .values(
          gradeIds.map((grade_id) => ({ game_id: gameId, product_id: productId, grade_id, created_at: sql`now()` })),
        )
        .onConflictDoNothing();
    },
    async preview(tx, gameId, productId, grades, sampleLimit) {
      // One judgment per item: the CTE is materialized and both answers read it.
      const scope = sql`i.game_id = ${gameId} AND i.product_id = ${productId} AND i.deleted_at IS NULL`;
      const result = await withoutJit(tx, () =>
        connOf(tx).db.execute(
          sql`WITH judged AS MATERIALIZED (
              SELECT g.id, i.grade AS before, g.grade AS after
              FROM (${gradedItems(grades, scope)}) g JOIN items.items i ON i.id = g.id
            )
            SELECT
              (SELECT COALESCE(jsonb_agg(jsonb_build_object('before', p.before, 'after', p.after, 'count', p.n)), '[]')
                 FROM (SELECT before, after, count(*)::int AS n FROM judged GROUP BY before, after) p) AS pairs,
              (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', s.id, 'before', s.before, 'after', s.after)
                                         ORDER BY s.id DESC), '[]')
                 FROM (SELECT id, before, after FROM judged WHERE before <> after ORDER BY id DESC
                       LIMIT ${sampleLimit}) s) AS samples`,
        ),
      );
      const [row] = result.rows as { pairs: unknown; samples: unknown }[];
      if (row === undefined) throw new Error("The ladder preview returned no row");
      return {
        pairs: row.pairs as { before: string; after: string; count: number }[],
        samples: row.samples as { id: string; before: string; after: string }[],
      };
    },
  };
}
