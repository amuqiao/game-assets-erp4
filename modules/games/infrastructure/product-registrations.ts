// The product registration repository over `games.products`.
import type { Tx } from "@erp4/platform";
import { connOf } from "@erp4/platform/connection";
import { and, asc, eq, sql } from "drizzle-orm";
import type { ProductRegistrations, RegistrationRow } from "../application/ports.ts";
import { products } from "./tables.ts";

/** Advisory lock key of the sync: one sync at a time across processes (an arbitrary constant, "games.products"). */
const SYNC_LOCK = 0x67616d65;

export function productRegistrations(): ProductRegistrations {
  return {
    async lock(tx) {
      await connOf(tx).db.execute(sql`SELECT pg_advisory_xact_lock(${SYNC_LOCK})`);
    },

    async listAll(tx) {
      const rows = await connOf(tx)
        .db.select({
          game_id: products.game_id,
          product_id: products.product_id,
          deactivated_at: products.deactivated_at,
        })
        .from(products);
      return rows.map((row) => ({
        game_id: row.game_id,
        product_id: row.product_id,
        deactivated: row.deactivated_at !== null,
      }));
    },

    async listGame(tx: Tx, gameId: string) {
      const rows = await connOf(tx)
        .db.select()
        .from(products)
        .where(eq(products.game_id, gameId))
        .orderBy(asc(products.position), asc(products.product_id));
      return rows as RegistrationRow[];
    },

    async insert(tx, declared, now) {
      await connOf(tx)
        .db.insert(products)
        .values(
          declared.map((p) => ({
            game_id: p.game_id,
            product_id: p.product_id,
            declaration: p.declaration,
            position: p.position,
            registered_at: now,
          })),
        );
    },

    async refresh(tx, declared) {
      const { db } = connOf(tx);
      for (const p of declared)
        await db
          .update(products)
          .set({ declaration: p.declaration, position: p.position, deactivated_at: null })
          .where(and(eq(products.game_id, p.game_id), eq(products.product_id, p.product_id)));
    },

    async deactivate(tx, keys, now) {
      const { db } = connOf(tx);
      for (const key of keys)
        await db
          .update(products)
          .set({ deactivated_at: now })
          .where(and(eq(products.game_id, key.game_id), eq(products.product_id, key.product_id)));
    },
  };
}
