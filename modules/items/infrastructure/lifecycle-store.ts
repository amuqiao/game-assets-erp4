// The product lifecycle store over `items.items`, `items.grade_ladders` and `items.grade_tombstones` (ADR-0043 §5).
import { connOf } from "@erp4/platform/connection";
import { sql } from "drizzle-orm";
import type { ItemLifecycleStore, LifecycleRow } from "../application/lifecycle-ports.ts";
import { arrayOf } from "./sql/conditions.ts";

const COLUMNS = sql`i.id, i.attributes, i.media_type, i.content_sha256, i.content_size_bytes, i.report_media_type, i.deleted_at IS NOT NULL AS deleted`;

type Raw = Omit<LifecycleRow, "content_size_bytes"> & { content_size_bytes: string | number };
const rowOf = (r: Raw): LifecycleRow => ({ ...r, content_size_bytes: Number(r.content_size_bytes) });

export function itemLifecycleStore(): ItemLifecycleStore {
  return {
    async page(tx, gameId, productId, after, limit) {
      const result = await connOf(tx).db.execute(
        sql`SELECT ${COLUMNS} FROM items.items i
            WHERE i.game_id = ${gameId} AND i.product_id = ${productId} AND (${after}::uuid IS NULL OR i.id > ${after}::uuid)
            ORDER BY i.id LIMIT ${limit}`,
      );
      return (result.rows as Raw[]).map(rowOf);
    },

    async lock(tx, gameId, ids) {
      if (ids.length === 0) return [];
      const result = await connOf(tx).db.execute(
        sql`SELECT ${COLUMNS} FROM items.items i
            WHERE i.game_id = ${gameId} AND i.id = ANY(${arrayOf(ids, "uuid")}) ORDER BY i.id FOR UPDATE`,
      );
      return (result.rows as Raw[]).map(rowOf);
    },

    async rewrite(tx, id, attributes, productId) {
      await connOf(tx).db.execute(
        sql`UPDATE items.items SET attributes = ${JSON.stringify(attributes)}::jsonb, product_id = ${productId} WHERE id = ${id}::uuid`,
      );
    },

    async trash(tx, id, reason) {
      await connOf(tx).db.execute(
        sql`UPDATE items.items SET deleted_at = now(), deletion_generation = deletion_generation + 1, deletion_reason = ${reason}
            WHERE id = ${id}::uuid AND deleted_at IS NULL`,
      );
    },

    async renameLadder(tx, gameId, from, to) {
      const { db } = connOf(tx);
      const found = await db.execute(
        sql`SELECT product_id, source FROM items.grade_ladders WHERE game_id = ${gameId} AND product_id IN (${from}, ${to})`,
      );
      const ladders = found.rows as { product_id: string; source: string }[];
      const old = ladders.find((l) => l.product_id === from);
      const target = ladders.find((l) => l.product_id === to);
      const buried = await db.execute(
        sql`DELETE FROM items.grade_tombstones WHERE game_id = ${gameId} AND product_id = ${from} RETURNING grade_id, created_at`,
      );
      // A ladder of the code's default is the code's to write: the renamed product's own row (the new code's default)
      // stays. A runtime ladder is the user's: it moves, and the target's own row is dropped.
      if (old !== undefined && old.source !== "RUNTIME" && target !== undefined)
        await db.execute(sql`DELETE FROM items.grade_ladders WHERE game_id = ${gameId} AND product_id = ${from}`);
      else {
        await db.execute(sql`DELETE FROM items.grade_ladders WHERE game_id = ${gameId} AND product_id = ${to}`);
        await db.execute(
          sql`UPDATE items.grade_ladders SET product_id = ${to} WHERE game_id = ${gameId} AND product_id = ${from}`,
        );
      }
      for (const t of buried.rows as { grade_id: string; created_at: Date }[])
        await db.execute(
          sql`INSERT INTO items.grade_tombstones (game_id, product_id, grade_id, created_at) VALUES (${gameId}, ${to}, ${t.grade_id}, ${t.created_at})`,
        );
    },

    async dropLadder(tx, gameId, productId) {
      await connOf(tx).db.execute(
        sql`DELETE FROM items.grade_ladders WHERE game_id = ${gameId} AND product_id = ${productId}`,
      );
    },

    async downstream(tx, gameId, productId) {
      const result = await connOf(tx).db.execute(
        sql`SELECT DISTINCT d.id, d.product_id FROM items.item_sources s
            JOIN items.items src ON src.id = s.source_item_id AND src.game_id = ${gameId} AND src.product_id = ${productId}
            JOIN items.items d ON d.id = s.item_id AND d.product_id <> ${productId}`,
      );
      return result.rows as { id: string; product_id: string }[];
    },
  };
}
