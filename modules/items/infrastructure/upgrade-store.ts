// 升级合同的 SQL：渲染记录的出图配方（`items.model_renders`，经模型件归属到游戏）。
import { connOf } from "@erp4/platform/connection";
import type { UpgradeStore } from "../application/upgrade-contract.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function itemsUpgradeStore(): UpgradeStore {
  return {
    async recipes(tx, gameId, renderIds) {
      const ids = [...new Set(renderIds.filter((id) => UUID.test(id)).map((id) => id.toLowerCase()))];
      if (ids.length === 0) return [];
      const result = await connOf(tx).client.query(
        `SELECT r.id AS render_id, r.model_id, r.name, r.recipe
           FROM items.model_renders r JOIN items.items i ON i.id = r.model_id
          WHERE i.game_id = $1 AND r.id = ANY($2::uuid[]) ORDER BY r.id`,
        [gameId, ids],
      );
      return result.rows.map((r) => ({
        render_id: r.render_id as string,
        model_id: r.model_id as string,
        name: r.name as string,
        recipe: r.recipe as Record<string, unknown>,
      }));
    },

    async merge(tx, gameId, renderId, fields) {
      if (!UUID.test(renderId)) return null;
      const client = connOf(tx).client;
      const found = await client.query(
        `SELECT r.id, r.model_id, r.name, r.recipe
           FROM items.model_renders r JOIN items.items i ON i.id = r.model_id
          WHERE i.game_id = $1 AND r.id = $2::uuid FOR UPDATE OF r`,
        [gameId, renderId.toLowerCase()],
      );
      const row = found.rows[0] as { model_id: string; name: string; recipe: Record<string, unknown> } | undefined;
      if (row === undefined) return null;
      await client.query("UPDATE items.model_renders SET recipe = recipe || $2::jsonb WHERE id = $1::uuid", [
        renderId.toLowerCase(),
        JSON.stringify(fields),
      ]);
      return { model_id: row.model_id, name: row.name, before: row.recipe };
    },
  };
}
