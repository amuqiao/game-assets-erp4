// The item store of deletion and the trash (ADR-0020; M5 2B) over `items.items`, `items.item_sources` and
// `items.blobs`. Ids that are not UUIDs name no item and never reach SQL. Lock order is the platform's (ladder rows →
// items → album rows → cells): `lock` takes the item rows FOR UPDATE in id order, after any ladder row the caller needs.
import type { Tx } from "@erp4/platform";
import { connOf } from "@erp4/platform/connection";
import { type SQL, sql } from "drizzle-orm";
import type { DerivedRecord, ItemTrashStore, TrashItemRecord, TrashListFilter } from "../application/trash-ports.ts";
import { arrayOf } from "./sql/conditions.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const wellFormed = (ids: readonly string[]) => [
  ...new Set(ids.filter((id) => UUID.test(id)).map((id) => id.toLowerCase())),
];

const COLUMNS = sql.raw(
  "i.id, i.product_id, i.attributes, i.grade, i.content_sha256, i.report_sha256, i.deletion_generation, " +
    // ISO 8601 text: raw queries get timestamps as text, and this form parses everywhere.
    "to_json(i.deleted_at) #>> '{}' AS deleted_at",
);

type Row = Record<string, unknown>;

async function rows(tx: Tx, query: SQL): Promise<Row[]> {
  return (await connOf(tx).db.execute(query)).rows as Row[];
}

function recordOf(row: Row): TrashItemRecord {
  return {
    id: row.id as string,
    product_id: row.product_id as string,
    attributes: row.attributes as Record<string, unknown>,
    grade: row.grade as string,
    content_sha256: row.content_sha256 as string,
    report_sha256: (row.report_sha256 as string | null) ?? null,
    deleted_at: row.deleted_at === null ? null : new Date(row.deleted_at as string),
    deletion_generation: row.deletion_generation as number,
  };
}

/** `%`, `_` and `\` match literally (ILIKE … ESCAPE '\'). */
const likeLiteral = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`);

function listWhere(filter: TrashListFilter): SQL {
  const parts: SQL[] = [sql`i.game_id = ${filter.game_id}`, sql`i.deleted_at IS NOT NULL`];
  if (filter.q !== undefined) {
    const title =
      filter.q.titles.length === 0
        ? sql`NULL::text`
        : sql`(CASE i.product_id ${sql.join(
            filter.q.titles.map(
              (t) => sql`WHEN ${t.product_id}::text THEN i.attributes ->> ${t.title_attribute}::text`,
            ),
            sql` `,
          )} END)`;
    const named = sql`COALESCE(${title} ILIKE ${`%${likeLiteral(filter.q.text)}%`} ESCAPE '\\', false)`;
    parts.push(
      filter.q.id_suffix ? sql`(${named} OR i.id::text ILIKE ${`%${likeLiteral(filter.q.text)}`} ESCAPE '\\')` : named,
    );
  }
  if (filter.deleted_from !== undefined)
    parts.push(sql`i.deleted_at >= ${filter.deleted_from.toISOString()}::timestamptz`);
  if (filter.deleted_to !== undefined) parts.push(sql`i.deleted_at < ${filter.deleted_to.toISOString()}::timestamptz`);
  return sql.join(parts, sql` AND `);
}

async function single(tx: Tx, query: SQL, id: string): Promise<TrashItemRecord> {
  const [row] = await rows(tx, query);
  if (row === undefined) throw new Error(`Item ${id} vanished under its row lock`);
  return recordOf(row);
}

export function itemTrashStore(): ItemTrashStore {
  return {
    async lock(tx, gameId, ids) {
      const wanted = wellFormed(ids);
      if (wanted.length === 0) return [];
      const found = await rows(
        tx,
        sql`SELECT ${COLUMNS} FROM items.items i
            WHERE i.game_id = ${gameId} AND i.id = ANY(${arrayOf(wanted, "uuid")}) ORDER BY i.id FOR UPDATE`,
      );
      return found.map(recordOf);
    },

    async read(tx, gameId, ids) {
      const wanted = wellFormed(ids);
      if (wanted.length === 0) return [];
      const found = await rows(
        tx,
        sql`SELECT ${COLUMNS} FROM items.items i WHERE i.game_id = ${gameId} AND i.id = ANY(${arrayOf(wanted, "uuid")})`,
      );
      return found.map(recordOf);
    },

    async liveDerived(tx, ids) {
      const wanted = wellFormed(ids);
      if (wanted.length === 0) return [];
      const found = await rows(
        tx,
        sql`SELECT DISTINCT s.source_item_id, d.id, d.product_id, d.attributes FROM items.item_sources s
            JOIN items.items d ON d.id = s.item_id AND d.deleted_at IS NULL
            WHERE s.source_item_id = ANY(${arrayOf(wanted, "uuid")}) ORDER BY s.source_item_id, d.id`,
      );
      return found.map(
        (r): DerivedRecord => ({
          source_item_id: r.source_item_id as string,
          id: r.id as string,
          product_id: r.product_id as string,
          attributes: r.attributes as Record<string, unknown>,
        }),
      );
    },

    async descendants(tx, gameId, ids) {
      const wanted = wellFormed(ids);
      if (wanted.length === 0) return [];
      const found = await rows(
        tx,
        sql`WITH RECURSIVE down(id) AS (
              SELECT s.item_id FROM items.item_sources s WHERE s.source_item_id = ANY(${arrayOf(wanted, "uuid")})
              UNION
              SELECT s.item_id FROM items.item_sources s JOIN down d ON s.source_item_id = d.id
            )
            SELECT i.id, i.product_id FROM items.items i JOIN down d ON d.id = i.id
            WHERE i.game_id = ${gameId} AND NOT (i.id = ANY(${arrayOf(wanted, "uuid")})) ORDER BY i.id`,
      );
      return found.map((r) => ({ id: r.id as string, product_id: r.product_id as string }));
    },

    async sourcesInTrash(tx, ids) {
      const wanted = wellFormed(ids);
      if (wanted.length === 0) return new Map();
      const found = await rows(
        tx,
        sql`SELECT s.item_id, s.source_item_id FROM items.item_sources s
            JOIN items.items src ON src.id = s.source_item_id AND src.deleted_at IS NOT NULL
            WHERE s.item_id = ANY(${arrayOf(wanted, "uuid")}) ORDER BY s.item_id, s.source_item_id`,
      );
      const bySource = new Map<string, string[]>();
      for (const r of found) {
        const list = bySource.get(r.item_id as string) ?? [];
        if (!list.includes(r.source_item_id as string)) list.push(r.source_item_id as string);
        bySource.set(r.item_id as string, list);
      }
      return bySource;
    },

    async purgedSources(tx, ids) {
      const wanted = wellFormed(ids);
      if (wanted.length === 0) return new Map();
      const found = await rows(
        tx,
        sql`SELECT s.item_id, s.role, s.source_item_id FROM items.item_sources s
            WHERE s.item_id = ANY(${arrayOf(wanted, "uuid")})
              AND NOT EXISTS (SELECT 1 FROM items.items src WHERE src.id = s.source_item_id)
            ORDER BY s.item_id, s.role, s.position`,
      );
      const byItem = new Map<string, { role: string; source_item_id: string }[]>();
      for (const r of found)
        byItem.set(r.item_id as string, [
          ...(byItem.get(r.item_id as string) ?? []),
          { role: r.role as string, source_item_id: r.source_item_id as string },
        ]);
      return byItem;
    },

    markDeleted: (tx, id) =>
      single(
        tx,
        sql`UPDATE items.items i SET deleted_at = now(), deletion_generation = i.deletion_generation + 1
            WHERE i.id = ${id}::uuid RETURNING ${COLUMNS}`,
        id,
      ),

    markRestored: (tx, id) =>
      single(
        tx,
        sql`UPDATE items.items i SET deleted_at = NULL, deletion_reason = NULL WHERE i.id = ${id}::uuid RETURNING ${COLUMNS}`,
        id,
      ),

    async remove(tx, id) {
      const result = await connOf(tx).db.execute(sql`DELETE FROM items.items WHERE id = ${id}::uuid`);
      if (result.rowCount !== 1) throw new Error(`Item ${id} vanished under its row lock`);
    },

    async unreference(tx, sha256s) {
      const wanted = [...new Set(sha256s)];
      if (wanted.length === 0) return;
      // 先锁摘要，再以新语句快照检查全部持有者，和并发登记串行。
      await connOf(tx).db.execute(
        sql`SELECT sha256 FROM items.blobs WHERE sha256=ANY(${arrayOf(wanted, "text")}) ORDER BY sha256 FOR UPDATE`,
      );
      await connOf(tx).db.execute(
        sql`UPDATE items.blobs b SET unreferenced_since = now()
            WHERE b.sha256 = ANY(${arrayOf(wanted, "text")}) AND b.unreferenced_since IS NULL
              AND NOT EXISTS (SELECT 1 FROM items.items i WHERE i.content_sha256 = b.sha256)
              AND NOT EXISTS (SELECT 1 FROM items.items i WHERE i.report_sha256 = b.sha256)
              AND NOT EXISTS (SELECT 1 FROM items.model_renders r WHERE r.content_sha256=b.sha256)`,
      );
    },

    async listDeleted(tx, filter) {
      const where = listWhere(filter);
      const direction = sql.raw(filter.order === "deleted_at" ? "ASC" : "DESC");
      const page = await rows(
        tx,
        sql`SELECT ${COLUMNS} FROM items.items i WHERE ${where}
            ORDER BY i.deleted_at ${direction}, i.id ${direction} LIMIT ${filter.limit}`,
      );
      const [counted] = await rows(tx, sql`SELECT count(*)::int AS n FROM items.items i WHERE ${where}`);
      return { rows: page.map(recordOf), total: (counted?.n as number | undefined) ?? 0 };
    },
  };
}
