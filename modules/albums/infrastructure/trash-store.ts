// The album store of the trash (ADR-0020 §2–§3; M5 2B) over `albums.albums`, `albums.slots` and `albums.cells`, apart
// from album-store.ts so the M5 blocks touch separate files. Ids that are not UUIDs name nothing and never reach SQL.
import type { Tx } from "@erp4/platform";
import { connOf } from "@erp4/platform/connection";
import type { AlbumTrashStore, TrashAlbumRecord, TrashAlbumRow } from "../application/trash.ts";
import type { AlbumStateValue } from "../domain/rules.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (id: string) => UUID.test(id);
const wellFormed = (ids: readonly string[]) => [...new Set(ids.filter(isUuid).map((id) => id.toLowerCase()))];

type Row = Record<string, unknown>;

async function query(tx: Tx, text: string, values: readonly unknown[] = []): Promise<Row[]> {
  return (await connOf(tx).client.query(text, values as unknown[])).rows as Row[];
}

const COLUMNS =
  "a.content_version, a.id, a.game_id, a.name, a.exporter, a.manifest_pack, a.manifest_digest, a.contract_digest, a.state, a.revision, a.published_at, a.created_at, a.updated_at, a.deleted_at, " +
  "a.deletion_generation";

function recordOf(row: Row): TrashAlbumRecord {
  return {
    id: row.id as string,
    game_id: row.game_id as string,
    name: row.name as string,
    exporter: row.exporter as string,
    manifest:
      row.manifest_pack === null || row.manifest_pack === undefined
        ? null
        : {
            pack: row.manifest_pack as string,
            digest: row.manifest_digest as string,
            ...(row.contract_digest ? { contract_digest: row.contract_digest as string } : {}),
          },
    state: row.state as AlbumStateValue,
    content_version: Number(row.content_version),
    archives: [],
    revision: Number(row.revision),
    published_at: (row.published_at as Date | null) ?? null,
    created_at: row.created_at as Date,
    updated_at: row.updated_at as Date,
    deleted_at: (row.deleted_at as Date | null) ?? null,
    deletion_generation: row.deletion_generation as number,
  };
}

const likeLiteral = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`);

export function albumTrashStore(): AlbumTrashStore {
  return {
    async lock(tx, gameId, ids) {
      const wanted = wellFormed(ids);
      if (wanted.length === 0) return [];
      const rows = await query(
        tx,
        `SELECT ${COLUMNS} FROM albums.albums a WHERE a.game_id = $1 AND a.id = ANY($2::uuid[]) ORDER BY a.id FOR UPDATE`,
        [gameId, wanted],
      );
      return rows.map(recordOf);
    },

    async find(tx, gameId, albumId) {
      if (!isUuid(albumId)) return undefined;
      const [row] = await query(tx, `SELECT ${COLUMNS} FROM albums.albums a WHERE a.id = $1 AND a.game_id = $2`, [
        albumId,
        gameId,
      ]);
      return row === undefined ? undefined : recordOf(row);
    },

    async placedItems(tx, albumIds) {
      const wanted = wellFormed(albumIds);
      if (wanted.length === 0) return [];
      const rows = await query(
        tx,
        `SELECT DISTINCT item_id FROM albums.cells WHERE album_id = ANY($1::uuid[]) AND item_id IS NOT NULL
         ORDER BY item_id`,
        [wanted],
      );
      return rows.map((r) => r.item_id as string);
    },

    async restore(tx, albumId) {
      const [row] = await query(
        tx,
        `UPDATE albums.albums AS a SET deleted_at = NULL, state = 'DRAFT', published_at = NULL,
           content_version=a.content_version+1,revision = a.revision + 1, updated_at = now()
         WHERE a.id = $1 RETURNING ${COLUMNS}`,
        [albumId],
      );
      if (row === undefined) throw new Error(`Album ${albumId} vanished under its row lock`);
      return recordOf(row);
    },

    async remove(tx, albumId) {
      await query(tx, "DELETE FROM albums.cells WHERE album_id = $1", [albumId]);
      await query(tx, "DELETE FROM albums.slots WHERE album_id = $1", [albumId]);
      const [row] = await query(tx, "DELETE FROM albums.albums WHERE id = $1 RETURNING id", [albumId]);
      if (row === undefined) throw new Error(`Album ${albumId} vanished under its row lock`);
    },

    async listDeleted(tx, filter) {
      const values: unknown[] = [filter.game_id];
      const where = ["a.game_id = $1", "a.deleted_at IS NOT NULL"];
      const add = (clause: (n: number) => string, value: unknown) => {
        values.push(value);
        where.push(clause(values.length));
      };
      if (filter.q !== undefined) add((n) => `a.name ILIKE $${n} ESCAPE '\\'`, `%${likeLiteral(filter.q)}%`);
      if (filter.deleted_from !== undefined) add((n) => `a.deleted_at >= $${n}`, filter.deleted_from);
      if (filter.deleted_to !== undefined) add((n) => `a.deleted_at < $${n}`, filter.deleted_to);
      const direction = filter.order === "deleted_at" ? "ASC" : "DESC";
      const from = `FROM albums.albums a WHERE ${where.join(" AND ")}`;
      const page = await query(
        tx,
        `SELECT a.id, a.name, a.deleted_at, a.deletion_generation,
                (SELECT c.item_id FROM albums.cells c JOIN albums.slots s ON s.id = c.slot_id
                 WHERE c.album_id = a.id AND c.item_id IS NOT NULL
                 ORDER BY s.position, s.id, c.product_id, c.ordinal, c.id LIMIT 1) AS cover_item_id
         ${from} ORDER BY a.deleted_at ${direction}, a.id ${direction} LIMIT $${values.length + 1}`,
        [...values, filter.limit],
      );
      const [counted] = await query(tx, `SELECT count(*)::int AS n ${from}`, values);
      return {
        rows: page.map(
          (r): TrashAlbumRow => ({
            id: r.id as string,
            name: r.name as string,
            deleted_at: r.deleted_at as Date,
            deletion_generation: r.deletion_generation as number,
            cover_item_id: (r.cover_item_id as string | null) ?? null,
          }),
        ),
        total: (counted?.n as number | undefined) ?? 0,
      };
    },
  };
}
