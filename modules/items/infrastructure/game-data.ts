// items 模块的游戏数据（ADR-0043 §8）：件、来源链接、渲染记录、档位与渲染预设。原件按摘要跨游戏共享，不在这里删对象：
// 清除后沿用回收站的判定（锁台账行，再无任何件引用才标记 `unreferenced_since`），由 `items.reclaim_blobs` 回收。
import type { GameData, GameDataInventory, Tx } from "@erp4/platform";
import { connOf } from "@erp4/platform/connection";
import { itemTrashStore } from "./trash-store.ts";

/** 本游戏的件引用到的全部摘要：原件、报告、渲染图。 */
const GAME_DIGESTS = `
  SELECT i.content_sha256 AS sha FROM items.items i WHERE i.game_id = $1
  UNION SELECT i.report_sha256 FROM items.items i WHERE i.game_id = $1 AND i.report_sha256 IS NOT NULL
  UNION SELECT r.content_sha256 FROM items.model_renders r JOIN items.items i ON i.id = r.model_id WHERE i.game_id = $1`;

const ITEM_IDS = "SELECT id FROM items.items WHERE game_id = $1";

async function one(tx: Tx, text: string, gameId: string): Promise<Record<string, number>> {
  const result = await connOf(tx).client.query(text, [gameId]);
  return result.rows[0] as Record<string, number>;
}

export function itemsGameData(): GameData {
  const store = itemTrashStore();
  return {
    owner: "items",
    after: ["albums", "audio", "images", "play", "schedules"],

    async inventory(tx, gameId): Promise<GameDataInventory> {
      const rows = await one(
        tx,
        `SELECT
           (SELECT count(*) FROM items.items WHERE game_id = $1)
         + (SELECT count(*) FROM items.item_sources WHERE item_id IN (${ITEM_IDS}))
         + (SELECT count(*) FROM items.model_renders WHERE model_id IN (${ITEM_IDS}))
         + (SELECT count(*) FROM items.grade_tombstones WHERE game_id = $1)
         + (SELECT count(*) FROM items.grade_ladders WHERE game_id = $1)
         + (SELECT count(*) FROM items.render_presets WHERE game_id = $1)
         + (SELECT count(*) FROM items.audio_workspaces WHERE game_id = $1)
         + (SELECT count(*) FROM items.audio_workspace_items WHERE game_id = $1) AS rows`,
        gameId,
      );
      // 清除后会被标记为「无引用」的原件：只有本游戏的件引用它。
      const blobs = await one(
        tx,
        `SELECT count(*)::int AS objects, coalesce(sum(b.size_bytes), 0)::float8 AS bytes
           FROM (${GAME_DIGESTS}) mine JOIN items.blobs b ON b.sha256 = mine.sha
          WHERE NOT EXISTS (SELECT 1 FROM items.items i WHERE i.game_id <> $1 AND (i.content_sha256 = b.sha256 OR i.report_sha256 = b.sha256))
            AND NOT EXISTS (SELECT 1 FROM items.model_renders r JOIN items.items m ON m.id = r.model_id
                             WHERE m.game_id <> $1 AND r.content_sha256 = b.sha256)`,
        gameId,
      );
      return { rows: Number(rows.rows), objects: Number(blobs.objects), bytes: Number(blobs.bytes), cost: null };
    },

    async purge(tx, gameId) {
      const client = connOf(tx).client;
      const digests = (await client.query(GAME_DIGESTS, [gameId])).rows.map((r) => (r as { sha: string }).sha);
      // 来源链接与渲染记录随件删除级联；档位墓碑随档位级联。
      for (const text of [
        "DELETE FROM items.audio_workspaces WHERE game_id = $1",
        "DELETE FROM items.items WHERE game_id = $1",
        "DELETE FROM items.grade_ladders WHERE game_id = $1",
        "DELETE FROM items.render_presets WHERE game_id = $1",
      ])
        await client.query(text, [gameId]);
      await store.unreference(tx, digests);
    },
  };
}
