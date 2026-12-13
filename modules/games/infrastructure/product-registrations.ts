// The product registration repository over `games.products`, `games.product_plans` and `games.product_changes`.
import { newId, type PageQuery, pageOffset, type Tx } from "@erp4/platform";
import { connOf } from "@erp4/platform/connection";
import { and, asc, count, desc, eq, sql } from "drizzle-orm";
import type { NewChange, ProductRegistrations, RegistrationRow, StoredEntry } from "../application/ports.ts";
import { productChanges, productPlans, products } from "./tables.ts";

/** Advisory lock class of the lifecycle (an arbitrary constant, "games.products"); the game picks the key. */
const LIFECYCLE_LOCK = 0x67616d65;

export function productRegistrations(): ProductRegistrations {
  return {
    async lock(tx, gameId) {
      await connOf(tx).db.execute(sql`SELECT pg_advisory_xact_lock(${LIFECYCLE_LOCK}, hashtext(${gameId}))`);
    },

    async listGame(tx: Tx, gameId: string) {
      const rows = await connOf(tx)
        .db.select()
        .from(products)
        .where(eq(products.game_id, gameId))
        .orderBy(asc(products.position), asc(products.product_id));
      return rows as RegistrationRow[];
    },

    async insert(tx, rows, now) {
      if (rows.length === 0) return;
      await connOf(tx)
        .db.insert(products)
        .values(rows.map((r) => ({ ...r, registered_at: now })));
    },

    async update(tx, gameId, productId, patch) {
      await connOf(tx)
        .db.update(products)
        .set(patch)
        .where(and(eq(products.game_id, gameId), eq(products.product_id, productId)));
    },

    async remove(tx, gameId, productId) {
      await connOf(tx)
        .db.delete(products)
        .where(and(eq(products.game_id, gameId), eq(products.product_id, productId)));
    },

    async lockRow(tx, gameId, productId, mode) {
      const query = connOf(tx)
        .db.select()
        .from(products)
        .where(and(eq(products.game_id, gameId), eq(products.product_id, productId)));
      const [row] = await (mode === "SHARE" ? query.for("share") : query.for("update"));
      return (row as RegistrationRow | undefined) ?? null;
    },

    async readPlan(tx, gameId) {
      const [row] = await connOf(tx).db.select().from(productPlans).where(eq(productPlans.game_id, gameId));
      if (row === undefined) return null;
      return { entries: row.entries as StoredEntry[], code_digest: row.code_digest, computed_at: row.computed_at };
    },

    async writePlan(tx, gameId, plan) {
      const values = { entries: plan.entries, code_digest: plan.code_digest, computed_at: plan.computed_at };
      await connOf(tx)
        .db.insert(productPlans)
        .values({ game_id: gameId, ...values })
        .onConflictDoUpdate({ target: productPlans.game_id, set: values });
    },

    async addChange(tx, change: NewChange, now) {
      await connOf(tx)
        .db.insert(productChanges)
        .values({ ...change, id: newId(), created_at: now });
    },

    async listChanges(tx, gameId, productId, query: PageQuery) {
      const { db } = connOf(tx);
      const where = and(eq(productChanges.game_id, gameId), eq(productChanges.product_id, productId));
      const rows = await db
        .select()
        .from(productChanges)
        .where(where)
        .orderBy(desc(productChanges.created_at), desc(productChanges.id))
        .limit(query.page_size)
        .offset(pageOffset(query));
      const [total] = await db.select({ n: count() }).from(productChanges).where(where);
      return {
        items: rows.map((r) => ({
          id: r.id,
          product_id: r.product_id,
          category: r.category as "REGISTER",
          changes: r.changes as never,
          items_affected: r.items_affected,
          items_trashed: r.items_trashed,
          source: r.source as "STARTUP",
          job_id: r.job_id,
          created_at: r.created_at.toISOString(),
        })),
        total: total?.n ?? 0,
      };
    },
  };
}
