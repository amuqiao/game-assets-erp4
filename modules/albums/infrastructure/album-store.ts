// The album store over `albums.albums`, `albums.slots` and `albums.cells` (raw SQL through the transaction's pg
// client, arrays passed as array parameters). Ids that are not UUIDs name nothing and never reach SQL. `position` and
// `ordinal` are internal sort keys rewritten here under the album row lock (ADR-0026 §1).
import { savepoint, type Tx } from "@erp4/platform";
import { connOf } from "@erp4/platform/connection";
import type {
  AlbumChange,
  AlbumListPlan,
  AlbumListRecord,
  AlbumRecord,
  AlbumStore,
  CellRecord,
  NewSlot,
  PlacementRecord,
  SlotRecord,
  SlotStateValue,
} from "../application/ports.ts";
import type { AlbumStateValue } from "../domain/rules.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (id: string) => UUID.test(id);
const wellFormed = (ids: readonly string[]) => [...new Set(ids.filter(isUuid).map((id) => id.toLowerCase()))];

/** Rows per multi-row INSERT (6 parameters per cell, well under PostgreSQL's 65535). */
const CHUNK = 1000;
const UNIQUE_VIOLATION = "23505";

type Row = Record<string, unknown>;

async function query(tx: Tx, text: string, values: readonly unknown[] = []): Promise<Row[]> {
  const result = await connOf(tx).client.query(text, values as unknown[]);
  return result.rows as Row[];
}

const ALBUM_COLUMNS = `a.content_version, COALESCE((SELECT r.archives FROM albums.releases r
    WHERE r.album_id=a.id AND r.revision=a.revision), '[]'::jsonb) AS archives, a.id, a.game_id, a.name, a.exporter, a.manifest_pack, a.manifest_digest, a.contract_digest, a.state, a.revision, a.published_at, a.created_at, a.updated_at, a.deleted_at`;

function albumOf(row: Row): AlbumRecord {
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
    archives: row.archives as AlbumRecord["archives"],
    revision: Number(row.revision),
    published_at: (row.published_at as Date | null) ?? null,
    created_at: row.created_at as Date,
    updated_at: row.updated_at as Date,
    deleted_at: (row.deleted_at as Date | null) ?? null,
  };
}

function cellOf(row: Row): CellRecord {
  return {
    id: row.id as string,
    slot_id: row.slot_id as string,
    product_id: row.product_id as string,
    item_id: (row.item_id as string | null) ?? null,
    ordinal: row.ordinal as number,
  };
}

async function insertSlots(tx: Tx, albumId: string, slots: readonly (NewSlot & { state?: SlotStateValue })[]) {
  if (slots.length === 0) return;
  await query(
    tx,
    `INSERT INTO albums.slots (id, album_id, name, position, spec, state, title, brief, target, part, variant)
     SELECT s.id, $1, s.name, s.position, s.spec, s.state, s.title, s.brief, s.target, s.part, s.variant
     FROM unnest($2::uuid[], $3::text[], $4::int[], $5::jsonb[], $6::text[], $7::text[], $8::text[], $9::text[], $10::text[], $11::int[])
          AS s(id, name, position, spec, state, title, brief, target, part, variant)`,
    [
      albumId,
      slots.map((s) => s.id),
      slots.map((s) => s.name),
      slots.map((s) => s.position),
      slots.map((s) => (s.spec === undefined || s.spec === null ? null : JSON.stringify(s.spec))),
      slots.map((s) => s.state ?? "ACTIVE"),
      slots.map((s) => s.title ?? null),
      slots.map((s) => s.brief ?? null),
      slots.map((s) => s.target ?? s.name),
      slots.map((s) => s.part ?? null),
      slots.map((s) => s.variant ?? 1),
    ],
  );
}

const CELL_ORDER = "s.position, s.id, c.product_id, c.ordinal, c.id";

async function insertCells(tx: Tx, albumId: string, cells: readonly CellRecord[]): Promise<void> {
  for (let start = 0; start < cells.length; start += CHUNK) {
    const chunk = cells.slice(start, start + CHUNK);
    const values: unknown[] = [];
    const tuples = chunk.map((c, i) => {
      values.push(c.id, albumId, c.slot_id, c.product_id, c.item_id, c.ordinal);
      const b = i * 6;
      return `($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5}, $${b + 6})`;
    });
    await query(
      tx,
      `INSERT INTO albums.cells (id, album_id, slot_id, product_id, item_id, ordinal) VALUES ${tuples.join(", ")}`,
      values,
    );
  }
}

/** `ORDER BY` of the list from validated sort values (`-` = descending); the id breaks ties. */
function listOrder(sort: readonly string[]): string {
  const columns: Record<string, string> = { updated_at: "a.updated_at", created_at: "a.created_at", name: "a.name" };
  const keys = sort.map((value) => {
    const desc = value.startsWith("-");
    const column = columns[desc ? value.slice(1) : value];
    if (column === undefined) throw new Error(`Unknown album sort ${value}`);
    return `${column} ${desc ? "DESC" : "ASC"}`;
  });
  return [...keys, "a.id DESC"].join(", ");
}

const likeLiteral = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`);

export function albumStore(): AlbumStore {
  return {
    async snapshot(tx) {
      await query(tx, "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");
    },

    async find(tx, gameId, albumId) {
      if (!isUuid(albumId)) return undefined;
      const [row] = await query(tx, `SELECT ${ALBUM_COLUMNS} FROM albums.albums a WHERE a.id = $1 AND a.game_id = $2`, [
        albumId,
        gameId,
      ]);
      return row === undefined ? undefined : albumOf(row);
    },

    async lock(tx, gameId, albumId, mode) {
      if (!isUuid(albumId)) return undefined;
      const [row] = await query(
        tx,
        `SELECT ${ALBUM_COLUMNS} FROM albums.albums a WHERE a.id = $1 AND a.game_id = $2 FOR ${mode === "UPDATE" ? "UPDATE" : "SHARE"}`,
        [albumId, gameId],
      );
      return row === undefined ? undefined : albumOf(row);
    },

    async lockPack(tx, gameId, pack) {
      // Applications of one pack wait for each other here, so two first applications cannot both create the album.
      await query(tx, "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`albums.pack:${gameId}:${pack}`]);
      const [row] = await query(
        tx,
        `SELECT ${ALBUM_COLUMNS} FROM albums.albums a WHERE a.game_id = $1 AND a.manifest_pack = $2 FOR UPDATE`,
        [gameId, pack],
      );
      return row === undefined ? undefined : albumOf(row);
    },

    async slots(tx, albumId) {
      const rows = await query(
        tx,
        "SELECT id, name, position, spec, state, title, brief, target, part, variant FROM albums.slots WHERE album_id = $1 ORDER BY position, id",
        [albumId],
      );
      return rows.map(
        (r): SlotRecord => ({
          id: r.id as string,
          name: r.name as string,
          position: r.position as number,
          spec: (r.spec as Record<string, unknown> | null) ?? null,
          state: r.state as SlotStateValue,
          title: (r.title as string | null) ?? null,
          brief: (r.brief as string | null) ?? null,
          target: r.target as string,
          part: (r.part as string | null) ?? null,
          variant: r.variant as number,
        }),
      );
    },

    async cells(tx, albumId) {
      const rows = await query(
        tx,
        `SELECT c.id, c.slot_id, c.product_id, c.item_id, c.ordinal FROM albums.cells c
         JOIN albums.slots s ON s.id = c.slot_id WHERE c.album_id = $1 ORDER BY ${CELL_ORDER}`,
        [albumId],
      );
      return rows.map(cellOf);
    },

    async lockCells(tx, albumId, cellIds) {
      const wanted = wellFormed(cellIds);
      if (wanted.length === 0) return [];
      const rows = await query(
        tx,
        `SELECT id, slot_id, product_id, item_id, ordinal FROM albums.cells
         WHERE album_id = $1 AND id = ANY($2::uuid[]) ORDER BY id FOR UPDATE`,
        [albumId, wanted],
      );
      return rows.map(cellOf);
    },

    async insert(tx, album) {
      const [row] = await query(
        tx,
        `INSERT INTO albums.albums AS a (id, game_id, name, exporter, manifest_pack, manifest_digest, contract_digest, state, revision, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'DRAFT', 0, now(), now()) RETURNING ${ALBUM_COLUMNS}`,
        [
          album.id,
          album.game_id,
          album.name,
          album.exporter,
          album.manifest?.pack ?? null,
          album.manifest?.digest ?? null,
          album.manifest?.contract_digest ?? null,
        ],
      );
      await insertSlots(tx, album.id, album.slots);
      await insertCells(tx, album.id, album.cells);
      return albumOf(row as Row);
    },

    async recordRelease(tx, album, release) {
      await query(
        tx,
        `INSERT INTO albums.releases
       (album_id,game_id,album_name,revision,review_digest,rule_version,archives,item_ids,published_at)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          album.id,
          album.game_id,
          album.name,
          album.revision + 1,
          release.review_digest,
          release.rule_version,
          JSON.stringify(release.archives),
          release.item_ids,
          release.published_at,
        ],
      );
    },
    async withdrawRelease(tx, album) {
      const rows = await query(tx, "DELETE FROM albums.releases WHERE album_id=$1 AND revision=$2 RETURNING revision", [
        album.id,
        album.revision,
      ]);
      if (rows.length !== 1) throw new Error("Missing release to withdraw");
    },
    async update(tx, albumId, change: AlbumChange) {
      const sets = ["content_version = a.content_version + 1", "revision = a.revision + 1", "updated_at = now()"];
      const values: unknown[] = [albumId];
      if (change.name !== undefined) {
        values.push(change.name);
        sets.push(`name = $${values.length}`);
      }
      if (change.state !== undefined) {
        values.push(change.state);
        sets.push(`state = $${values.length}`);
      }
      if (change.manifest_digest !== undefined) {
        values.push(change.manifest_digest);
        sets.push(`manifest_digest = $${values.length}`);
      }
      if (change.published instanceof Date) {
        values.push(change.published);
        sets.push(`published_at = $${values.length}`);
      } else if (change.published !== undefined)
        sets.push(change.published ? "published_at = now()" : "published_at = NULL");
      if (change.deleted === true) sets.push("deleted_at = now()", "deletion_generation = a.deletion_generation + 1");
      const [row] = await query(
        tx,
        `UPDATE albums.albums AS a SET ${sets.join(", ")} WHERE a.id = $1 RETURNING ${ALBUM_COLUMNS}`,
        values,
      );
      if (row === undefined) throw new Error(`Album ${albumId} vanished under its row lock`);
      return albumOf(row);
    },

    async touch(tx, albumId) {
      await query(tx, "UPDATE albums.albums SET content_version=content_version+1, updated_at = now() WHERE id = $1", [
        albumId,
      ]);
    },

    async writeStructure(tx, albumId, plan) {
      if (plan.removedCellIds.length > 0)
        await query(tx, "DELETE FROM albums.cells WHERE album_id = $1 AND id = ANY($2::uuid[])", [
          albumId,
          plan.removedCellIds,
        ]);
      if (plan.removedSlotIds.length > 0)
        await query(tx, "DELETE FROM albums.slots WHERE album_id = $1 AND id = ANY($2::uuid[])", [
          albumId,
          plan.removedSlotIds,
        ]);
      const kept = plan.slots.filter((s) => !s.isNew);
      if (kept.length > 0)
        await query(
          tx,
          // A renamed slot of an album nobody binds to a manifest is its own target again (ADR-0044 §7: ERP4 never parses a name).
          `UPDATE albums.slots AS t SET
             target = CASE WHEN t.name <> s.name THEN s.name ELSE t.target END,
             part = CASE WHEN t.name <> s.name THEN NULL ELSE t.part END,
             variant = CASE WHEN t.name <> s.name THEN 1 ELSE t.variant END,
             name = s.name, position = s.position, spec = CASE WHEN s.change_spec THEN s.spec ELSE t.spec END
           FROM unnest($2::uuid[], $3::text[], $4::int[], $5::boolean[], $6::jsonb[]) AS s(id, name, position, change_spec, spec)
           WHERE t.id = s.id AND t.album_id = $1`,
          [
            albumId,
            kept.map((s) => s.id),
            kept.map((s) => s.name),
            kept.map((s) => s.position),
            kept.map((s) => s.spec !== undefined),
            kept.map((s) => (s.spec == null ? null : JSON.stringify(s.spec))),
          ],
        );
      if (plan.clearedSpecSlotIds.length > 0)
        await query(tx, "UPDATE albums.slots SET spec = NULL WHERE album_id = $1 AND id = ANY($2::uuid[])", [
          albumId,
          plan.clearedSpecSlotIds,
        ]);
      await insertSlots(
        tx,
        albumId,
        plan.slots.filter((s) => s.isNew),
      );
      if (plan.renumbered.length > 0)
        await query(
          tx,
          `UPDATE albums.cells AS t SET ordinal = v.ordinal FROM unnest($2::uuid[], $3::int[]) AS v(id, ordinal)
           WHERE t.id = v.id AND t.album_id = $1`,
          [albumId, plan.renumbered.map((c) => c.id), plan.renumbered.map((c) => c.ordinal)],
        );
      await insertCells(
        tx,
        albumId,
        plan.added.map((c) => ({ ...c, item_id: null })),
      );
    },

    async updateSlots(tx, albumId, slots) {
      if (slots.length === 0) return;
      await query(
        tx,
        `UPDATE albums.slots AS t SET name = v.name, spec = v.spec, state = v.state, title = v.title, brief = v.brief,
                target = v.target, part = v.part, variant = v.variant
         FROM unnest($2::uuid[], $3::text[], $4::jsonb[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[], $10::int[])
              AS v(id, name, spec, state, title, brief, target, part, variant)
         WHERE t.id = v.id AND t.album_id = $1`,
        [
          albumId,
          slots.map((s) => s.id),
          slots.map((s) => s.name),
          slots.map((s) => (s.spec === null ? null : JSON.stringify(s.spec))),
          slots.map((s) => s.state),
          slots.map((s) => s.title),
          slots.map((s) => s.brief),
          slots.map((s) => s.target),
          slots.map((s) => s.part),
          slots.map((s) => s.variant),
        ],
      );
    },

    async addSlots(tx, albumId, slots, cells) {
      await insertSlots(tx, albumId, slots);
      await insertCells(tx, albumId, cells);
    },

    async removeCells(tx, albumId, cellIds) {
      if (cellIds.length === 0) return;
      await query(tx, "DELETE FROM albums.cells WHERE album_id = $1 AND id = ANY($2::uuid[])", [albumId, cellIds]);
    },

    async deferItemUniqueness(tx) {
      await query(tx, "SET CONSTRAINTS albums.cells_album_item DEFERRED");
    },

    async setItems(tx, changes) {
      if (changes.length === 0) return;
      await query(
        tx,
        `UPDATE albums.cells AS t SET item_id = v.item_id FROM unnest($1::uuid[], $2::uuid[]) AS v(id, item_id)
         WHERE t.id = v.id`,
        [changes.map((c) => c.cell_id.toLowerCase()), changes.map((c) => c.item_id?.toLowerCase() ?? null)],
      );
    },

    async duplicatedItems(tx, albumId) {
      try {
        await savepoint(tx, () => query(tx, "SET CONSTRAINTS albums.cells_album_item IMMEDIATE"));
        return new Set();
      } catch (error) {
        if ((error as { code?: unknown }).code !== UNIQUE_VIOLATION) throw error;
      }
      const rows = await query(
        tx,
        `SELECT item_id FROM albums.cells WHERE album_id = $1 AND item_id IS NOT NULL
         GROUP BY item_id HAVING count(*) > 1`,
        [albumId],
      );
      return new Set(rows.map((r) => r.item_id as string));
    },

    async configRows(tx, gameId) {
      const found = await query(
        tx,
        `SELECT a.id, a.name, a.exporter, a.state,
                EXISTS (SELECT 1 FROM albums.slots s WHERE s.album_id = a.id AND s.spec IS NOT NULL) AS has_spec
         FROM albums.albums a WHERE a.game_id = $1 AND a.deleted_at IS NULL ORDER BY a.created_at, a.id`,
        [gameId],
      );
      return found.map((r) => ({
        id: r.id as string,
        name: r.name as string,
        exporter: r.exporter as string,
        state: r.state as AlbumStateValue,
        has_spec: r.has_spec as boolean,
      }));
    },

    async itemIds(tx, albumId) {
      const rows = await query(
        tx,
        "SELECT DISTINCT item_id FROM albums.cells WHERE album_id = $1 AND item_id IS NOT NULL ORDER BY item_id",
        [albumId],
      );
      return rows.map((r) => r.item_id as string);
    },

    async list(tx, plan: AlbumListPlan) {
      const f = plan.filter;
      const values: unknown[] = [f.game_id];
      const where = ["a.game_id = $1", "a.deleted_at IS NULL"];
      const add = (clause: (n: number) => string, value: unknown) => {
        values.push(value);
        where.push(clause(values.length));
      };
      if (f.ids !== undefined) add((n) => `a.id = ANY($${n}::uuid[])`, f.ids.filter(isUuid));
      if (f.states !== undefined) add((n) => `a.state = ANY($${n}::text[])`, f.states);
      if (f.q !== undefined) add((n) => `a.name ILIKE $${n} ESCAPE '\\'`, `%${likeLiteral(f.q)}%`);
      if (f.created_from !== undefined) add((n) => `a.created_at >= $${n}`, f.created_from);
      if (f.created_to !== undefined) add((n) => `a.created_at < $${n}`, f.created_to);
      if (f.updated_from !== undefined) add((n) => `a.updated_at >= $${n}`, f.updated_from);
      if (f.updated_to !== undefined) add((n) => `a.updated_at < $${n}`, f.updated_to);
      if (f.filled !== undefined)
        where.push(
          f.filled
            ? "fill.cells > 0 AND fill.filled = fill.cells"
            : "NOT (fill.cells > 0 AND fill.filled = fill.cells)",
        );
      const from = `FROM albums.albums a
        CROSS JOIN LATERAL (SELECT count(*)::int AS cells, count(c.item_id)::int AS filled
                            FROM albums.cells c WHERE c.album_id = a.id) fill
        WHERE ${where.join(" AND ")}`;
      const page = await query(
        tx,
        `SELECT ${ALBUM_COLUMNS}, fill.cells AS cell_count, fill.filled AS filled_count ${from}
         ORDER BY ${listOrder(plan.sort)} LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, plan.limit, plan.offset],
      );
      const [counted] = await query(tx, `SELECT count(*)::int AS n ${from}`, values);
      const ids = page.map((r) => r.id as string);
      const slotCounts = new Map<string, number>();
      const covers = new Map<string, string>();
      if (ids.length > 0) {
        for (const r of await query(
          tx,
          "SELECT album_id, count(*)::int AS n FROM albums.slots WHERE album_id = ANY($1::uuid[]) GROUP BY album_id",
          [ids],
        ))
          slotCounts.set(r.album_id as string, r.n as number);
        for (const r of await query(
          tx,
          `SELECT DISTINCT ON (c.album_id) c.album_id, c.item_id FROM albums.cells c JOIN albums.slots s ON s.id = c.slot_id
           WHERE c.album_id = ANY($1::uuid[]) AND c.item_id IS NOT NULL ORDER BY c.album_id, ${CELL_ORDER}`,
          [ids],
        ))
          covers.set(r.album_id as string, r.item_id as string);
      }
      return {
        rows: page.map(
          (r): AlbumListRecord => ({
            ...albumOf(r),
            slot_count: slotCounts.get(r.id as string) ?? 0,
            cell_count: r.cell_count as number,
            filled_count: r.filled_count as number,
            cover_item_id: covers.get(r.id as string) ?? null,
          }),
        ),
        total: (counted?.n as number | undefined) ?? 0,
      };
    },

    async placements(tx, gameId, itemId, page) {
      if (!isUuid(itemId)) return { rows: [], total: 0 };
      const from = `FROM albums.cells c JOIN albums.albums a ON a.id = c.album_id
        WHERE a.game_id = $1 AND a.deleted_at IS NULL AND c.item_id = $2`;
      const rows = await query(
        tx,
        `SELECT c.id AS cell_id, c.slot_id, c.item_id, a.id AS album_id, a.name AS album_name, a.state AS album_state,
                (SELECT count(*)::int FROM albums.slots s2 JOIN albums.slots s ON s.id = c.slot_id
                 WHERE s2.album_id = c.album_id AND (s2.position, s2.id) < (s.position, s.id)) AS slot_index
         ${from} ORDER BY a.id, c.id LIMIT $3 OFFSET $4`,
        [gameId, itemId.toLowerCase(), page.limit, page.offset],
      );
      const [counted] = await query(tx, `SELECT count(*)::int AS n ${from}`, [gameId, itemId.toLowerCase()]);
      return {
        rows: rows.map(
          (r): PlacementRecord => ({
            album_id: r.album_id as string,
            album_name: r.album_name as string,
            album_state: r.album_state as AlbumStateValue,
            slot_id: r.slot_id as string,
            slot_index: r.slot_index as number,
            cell_id: r.cell_id as string,
            item_id: r.item_id as string,
          }),
        ),
        total: (counted?.n as number | undefined) ?? 0,
      };
    },

    async holders(tx, itemIds) {
      const wanted = wellFormed(itemIds);
      if (wanted.length === 0) return [];
      const rows = await query(
        tx,
        `SELECT c.item_id, a.id AS album_id, a.name AS album_name FROM albums.cells c
         JOIN albums.albums a ON a.id = c.album_id
         WHERE c.item_id = ANY($1::uuid[]) AND a.deleted_at IS NULL
         UNION SELECT i.item_id, r.album_id,r.album_name FROM albums.releases r
         CROSS JOIN LATERAL unnest(r.item_ids) AS i(item_id)
         WHERE r.item_ids && $1::uuid[] AND i.item_id=ANY($1::uuid[]) ORDER BY 1,2`,
        [wanted],
      );
      return rows.map((r) => ({
        item_id: r.item_id as string,
        album_id: r.album_id as string,
        album_name: r.album_name as string,
      }));
    },
  };
}
