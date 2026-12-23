// albums 模块的游戏数据（ADR-0043 §8）：册、册位、格与发布记录。归档对象按摘要寻址、跨修订共享，不在这里删：删掉发布
// 记录后，锁台账行统计引用，再无任何发布记录引用的才标记 `unreferenced_since`，由 `albums.reclaim_archives` 回收
// （ADR-0026）。
import type { GameData } from "@erp4/platform";
import { connOf } from "@erp4/platform/connection";

/** 本游戏发布记录引用的归档：摘要与大小。 */
const GAME_ARCHIVES = `
  SELECT DISTINCT a ->> 'sha256' AS sha, (a ->> 'size')::bigint AS size
    FROM albums.releases r, jsonb_array_elements(r.archives) a WHERE r.game_id = $1`;

const ALBUM_IDS = "SELECT id FROM albums.albums WHERE game_id = $1";

export function albumsGameData(): GameData {
  return {
    owner: "albums",
    after: [],

    async inventory(tx, gameId) {
      const client = connOf(tx).client;
      const rows = (
        await client.query(
          `SELECT (SELECT count(*) FROM albums.albums WHERE game_id = $1)
                + (SELECT count(*) FROM albums.slots WHERE album_id IN (${ALBUM_IDS}))
                + (SELECT count(*) FROM albums.cells WHERE album_id IN (${ALBUM_IDS}))
                + (SELECT count(*) FROM albums.releases WHERE game_id = $1) AS rows`,
          [gameId],
        )
      ).rows[0] as { rows: string };
      // 清除后会被标记为「无引用」的归档：只有本游戏的发布记录引用它。
      const archives = (
        await client.query(
          `SELECT count(*)::int AS objects, coalesce(sum(mine.size), 0)::float8 AS bytes FROM (${GAME_ARCHIVES}) mine
            WHERE NOT EXISTS (SELECT 1 FROM albums.releases r, jsonb_array_elements(r.archives) a
                               WHERE r.game_id <> $1 AND a ->> 'sha256' = mine.sha)`,
          [gameId],
        )
      ).rows[0] as { objects: number; bytes: number };
      return { rows: Number(rows.rows), objects: archives.objects, bytes: Number(archives.bytes), cost: null };
    },

    async purge(tx, gameId) {
      const client = connOf(tx).client;
      const digests = (await client.query(GAME_ARCHIVES, [gameId])).rows.map((r) => (r as { sha: string }).sha);
      for (const text of [
        `DELETE FROM albums.cells WHERE album_id IN (${ALBUM_IDS})`,
        `DELETE FROM albums.slots WHERE album_id IN (${ALBUM_IDS})`,
        "DELETE FROM albums.releases WHERE game_id = $1",
        "DELETE FROM albums.albums WHERE game_id = $1",
      ])
        await client.query(text, [gameId]);
      if (digests.length === 0) return;
      // 先锁台账行，再以新语句快照统计引用，和并发发布登记串行（顺序同原件台账）。
      await client.query(
        "SELECT sha256 FROM albums.archives WHERE sha256 = ANY($1::text[]) ORDER BY sha256 FOR UPDATE",
        [digests],
      );
      await client.query(
        `UPDATE albums.archives g SET unreferenced_since = now()
          WHERE g.sha256 = ANY($1::text[]) AND g.unreferenced_since IS NULL
            AND NOT EXISTS (SELECT 1 FROM albums.releases r, jsonb_array_elements(r.archives) a
                             WHERE a ->> 'sha256' = g.sha256)`,
        [digests],
      );
    },
  };
}
