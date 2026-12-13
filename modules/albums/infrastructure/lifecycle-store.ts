// The product lifecycle's SQL over `albums.albums`, `albums.slots` and `albums.cells` (ADR-0043 §5).
import type { Tx } from "@erp4/platform";
import { connOf } from "@erp4/platform/connection";
import type { ProductLifecycleStore } from "../application/lifecycle-ports.ts";

async function query(tx: Tx, text: string, values: readonly unknown[]): Promise<Record<string, unknown>[]> {
  const result = await connOf(tx).client.query(text, values as unknown[]);
  return result.rows as Record<string, unknown>[];
}

/** The unpublished albums of the game having cells of the product, locked in id order. */
async function lockAffected(tx: Tx, gameId: string, productId: string): Promise<string[]> {
  const rows = await query(
    tx,
    `SELECT a.id FROM albums.albums a
     WHERE a.game_id = $1 AND a.state <> 'PUBLISHED'
       AND EXISTS (SELECT 1 FROM albums.cells c WHERE c.album_id = a.id AND c.product_id = $2)
     ORDER BY a.id FOR UPDATE`,
    [gameId, productId],
  );
  return rows.map((r) => r.id as string);
}

const bump = (tx: Tx, ids: readonly string[]) =>
  query(tx, "UPDATE albums.albums SET revision = revision + 1, updated_at = now() WHERE id = ANY($1::uuid[])", [ids]);

export function productLifecycleStore(): ProductLifecycleStore {
  return {
    async publishedWith(tx, gameId, productId) {
      const rows = await query(
        tx,
        `SELECT DISTINCT a.id, a.name FROM albums.albums a JOIN albums.cells c ON c.album_id = a.id
         WHERE a.game_id = $1 AND a.state = 'PUBLISHED' AND c.product_id = $2 ORDER BY a.id`,
        [gameId, productId],
      );
      return rows.map((r) => ({ id: r.id as string, name: r.name as string }));
    },

    async removeProduct(tx, gameId, productId) {
      const albums = await lockAffected(tx, gameId, productId);
      if (albums.length === 0) return { albums: 0, cells: 0, slots: 0 };
      const touched = await query(
        tx,
        "SELECT DISTINCT slot_id FROM albums.cells WHERE album_id = ANY($1::uuid[]) AND product_id = $2",
        [albums, productId],
      );
      const removed = await query(
        tx,
        "DELETE FROM albums.cells WHERE album_id = ANY($1::uuid[]) AND product_id = $2 RETURNING id",
        [albums, productId],
      );
      const gone = await query(
        tx,
        `DELETE FROM albums.slots s WHERE s.id = ANY($1::uuid[])
           AND NOT EXISTS (SELECT 1 FROM albums.cells c WHERE c.slot_id = s.id) RETURNING s.id`,
        [touched.map((r) => r.slot_id)],
      );
      await bump(tx, albums);
      return { albums: albums.length, cells: removed.length, slots: gone.length };
    },

    async renameProduct(tx, gameId, from, to) {
      const albums = await lockAffected(tx, gameId, from);
      if (albums.length === 0) return { albums: 0, cells: 0 };
      const moved = await query(
        tx,
        "UPDATE albums.cells SET product_id = $3 WHERE album_id = ANY($1::uuid[]) AND product_id = $2 RETURNING id",
        [albums, from, to],
      );
      await bump(tx, albums);
      return { albums: albums.length, cells: moved.length };
    },
  };
}
