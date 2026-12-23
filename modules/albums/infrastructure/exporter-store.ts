// 导出器曾用名的 SQL（`albums.albums.exporter`、`albums.releases.archives`），见 application/exporter-rename.ts。
import type { Tx } from "@erp4/platform";
import { connOf } from "@erp4/platform/connection";
import type { ExporterStore } from "../application/exporter-rename.ts";

async function query(tx: Tx, text: string, values: readonly unknown[]): Promise<Record<string, unknown>[]> {
  return (await connOf(tx).client.query(text, values as unknown[])).rows as Record<string, unknown>[];
}

export function exporterStore(): ExporterStore {
  return {
    async lockWithExporter(tx, gameId, formats) {
      const rows = await query(
        tx,
        `SELECT id, name, exporter FROM albums.albums
          WHERE game_id = $1 AND exporter = ANY($2::text[]) ORDER BY id FOR UPDATE`,
        [gameId, formats],
      );
      return rows.map((r) => ({ id: r.id as string, name: r.name as string, exporter: r.exporter as string }));
    },

    async setExporter(tx, albumId, exporter) {
      await query(tx, "UPDATE albums.albums SET exporter = $2 WHERE id = $1", [albumId, exporter]);
    },

    async releasesUsing(tx, gameId, formats) {
      if (formats.length === 0) return [];
      const rows = await query(
        tx,
        `SELECT DISTINCT r.album_id, r.album_name, f AS format
           FROM albums.releases r, unnest($2::text[]) f
          WHERE r.game_id = $1 AND r.withdrawn_at IS NULL AND r.archives @> jsonb_build_array(jsonb_build_object('format', f))
          ORDER BY f, r.album_id`,
        [gameId, formats],
      );
      return rows.map((r) => ({
        album_id: r.album_id as string,
        album_name: r.album_name as string,
        format: r.format as string,
      }));
    },
  };
}
