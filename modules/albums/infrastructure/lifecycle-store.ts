// The product lifecycle's SQL over `albums.albums`, `albums.slots` and `albums.cells` (ADR-0043 §5).
import type { Tx } from "@erp4/platform";
import { connOf } from "@erp4/platform/connection";
import type { ProductLifecycleStore } from "../application/lifecycle-ports.ts";

async function query(tx: Tx, text: string, values: readonly unknown[]): Promise<Record<string, unknown>[]> {
  const result = await connOf(tx).client.query(text, values as unknown[]);
  return result.rows as Record<string, unknown>[];
}

/**
 * 仍在发布的册。移进回收站时发布记录已撤销、恢复后是草稿，所以回收站里的册一律按未发布处理，不论 `state` 还写着什么。
 */
const PUBLISHED = "(a.state = 'PUBLISHED' AND a.deleted_at IS NULL)";

/** The unpublished albums of the game having cells of the product, locked in id order. */
async function lockAffected(tx: Tx, gameId: string, productId: string): Promise<string[]> {
  const rows = await query(
    tx,
    `SELECT a.id FROM albums.albums a
     WHERE a.game_id = $1 AND NOT ${PUBLISHED}
       AND EXISTS (SELECT 1 FROM albums.cells c WHERE c.album_id = a.id AND c.product_id = $2)
     ORDER BY a.id FOR UPDATE`,
    [gameId, productId],
  );
  return rows.map((r) => r.id as string);
}

const bump = (tx: Tx, ids: readonly string[]) =>
  query(
    tx,
    "UPDATE albums.albums SET content_version = content_version + 1, revision = revision + 1, updated_at = now() WHERE id = ANY($1::uuid[])",
    [ids],
  );

export function productLifecycleStore(): ProductLifecycleStore {
  return {
    async publishedWith(tx, gameId, productId) {
      const rows = await query(
        tx,
        `SELECT DISTINCT a.id, a.name FROM albums.albums a JOIN albums.cells c ON c.album_id = a.id
         WHERE a.game_id = $1 AND ${PUBLISHED} AND c.product_id = $2 ORDER BY a.id`,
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

    async releaseItems(tx, gameId, itemIds) {
      const albums = await query(
        tx,
        `SELECT a.id, a.name FROM albums.albums a
         WHERE a.game_id = $1 AND NOT ${PUBLISHED}
           AND EXISTS (SELECT 1 FROM albums.cells c WHERE c.album_id = a.id AND c.item_id = ANY($2::uuid[]))
         ORDER BY a.id FOR UPDATE`,
        [gameId, itemIds],
      );
      const released: { album_id: string; album_name: string; cells: { cell_id: string; item_id: string }[] }[] = [];
      for (const album of albums) {
        const cells = await query(
          tx,
          `UPDATE albums.cells c SET item_id = NULL
           FROM (SELECT id, item_id FROM albums.cells WHERE album_id = $1 AND item_id = ANY($2::uuid[]) ORDER BY id) old
           WHERE c.id = old.id RETURNING c.id AS cell_id, old.item_id AS item_id`,
          [album.id, itemIds],
        );
        released.push({
          album_id: album.id as string,
          album_name: album.name as string,
          cells: cells.map((c) => ({ cell_id: c.cell_id as string, item_id: c.item_id as string })),
        });
      }
      if (released.length > 0)
        await bump(
          tx,
          released.map((r) => r.album_id),
        );
      return released;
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
