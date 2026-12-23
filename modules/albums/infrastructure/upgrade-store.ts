// 升级合同读的 SQL：已发布册的册位规格（`albums.albums`、`albums.slots`、`albums.cells`）。
import { connOf } from "@erp4/platform/connection";
import type { UpgradeStore } from "../application/upgrade-contract.ts";

export function upgradeStore(): UpgradeStore {
  return {
    async publishedSlotSpecs(tx, gameId) {
      const result = await connOf(tx).client.query(
        `SELECT a.id AS album_id, s.id AS slot_id, c.product_id, c.item_id, s.spec
           FROM albums.albums a
           JOIN albums.slots s ON s.album_id = a.id
           JOIN albums.cells c ON c.slot_id = s.id AND c.album_id = a.id
          WHERE a.game_id = $1 AND a.state = 'PUBLISHED' AND s.spec IS NOT NULL AND c.item_id IS NOT NULL
          ORDER BY a.id, s.position, s.id, c.ordinal, c.id`,
        [gameId],
      );
      return result.rows.map((r) => ({
        album_id: r.album_id as string,
        slot_id: r.slot_id as string,
        product_id: r.product_id as string,
        item_id: r.item_id as string,
        spec: r.spec as Record<string, unknown>,
      }));
    },
  };
}
