// The share store over `play.shares` (raw SQL through the transaction's pg client). Ids that are not UUIDs name nothing
// and never reach SQL. The state filter computes the state in SQL the way `shareState` does (revoked first).
import type { Tx } from "@erp4/platform";
import { connOf } from "@erp4/platform/connection";
import type { PlayerUse } from "@erp4/sdk";
import type { ShareListPlan, ShareRecord, ShareStore } from "../application/ports.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Row = Record<string, unknown>;

async function query(tx: Tx, text: string, values: readonly unknown[] = []): Promise<Row[]> {
  const result = await connOf(tx).client.query(text, values as unknown[]);
  return result.rows as Row[];
}

const COLUMNS = "id, game_id, item_id, player_id, purpose, token_hash, created_at, expires_at, revoked_at";

function shareOf(row: Row): ShareRecord {
  return {
    id: row.id as string,
    game_id: row.game_id as string,
    item_id: row.item_id as string,
    player_id: row.player_id as string,
    purpose: row.purpose as PlayerUse,
    token_hash: row.token_hash as string,
    created_at: row.created_at as Date,
    expires_at: row.expires_at as Date,
    revoked_at: (row.revoked_at as Date | null) ?? null,
  };
}

/** `ORDER BY` from validated sort values (`-` = descending); the id breaks ties. */
function listOrder(sort: readonly string[]): string {
  const columns: Record<string, string> = { created_at: "created_at", expires_at: "expires_at" };
  const keys = sort.map((value) => {
    const desc = value.startsWith("-");
    const column = columns[desc ? value.slice(1) : value];
    if (column === undefined) throw new Error(`Unknown share sort ${value}`);
    return `${column} ${desc ? "DESC" : "ASC"}`;
  });
  return [...keys, "id DESC"].join(", ");
}

/** The state of a row at parameter `now`, as `shareState` computes it. */
const stateAt = (now: string) =>
  `(CASE WHEN revoked_at IS NOT NULL THEN 'REVOKED' WHEN expires_at <= ${now} THEN 'EXPIRED' ELSE 'ACTIVE' END)`;

export function shareStore(): ShareStore {
  return {
    async insert(tx, share) {
      await query(tx, `INSERT INTO play.shares (${COLUMNS}) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`, [
        share.id,
        share.game_id,
        share.item_id,
        share.player_id,
        share.purpose,
        share.token_hash,
        share.created_at,
        share.expires_at,
        share.revoked_at,
      ]);
    },

    async find(tx, shareId) {
      if (!UUID.test(shareId)) return undefined;
      const [row] = await query(tx, `SELECT ${COLUMNS} FROM play.shares WHERE id = $1`, [shareId]);
      return row === undefined ? undefined : shareOf(row);
    },

    async lock(tx, gameId, shareId) {
      if (!UUID.test(shareId)) return undefined;
      const [row] = await query(tx, `SELECT ${COLUMNS} FROM play.shares WHERE id = $1 AND game_id = $2 FOR UPDATE`, [
        shareId,
        gameId,
      ]);
      return row === undefined ? undefined : shareOf(row);
    },

    async revoke(tx, shareId, at) {
      const [row] = await query(tx, `UPDATE play.shares SET revoked_at = $2 WHERE id = $1 RETURNING ${COLUMNS}`, [
        shareId,
        at,
      ]);
      if (row === undefined) throw new Error(`Share ${shareId} vanished under its row lock`);
      return shareOf(row);
    },

    async list(tx, plan: ShareListPlan) {
      const { filter } = plan;
      if (filter.item_id !== undefined && !UUID.test(filter.item_id)) return { rows: [], total: 0 };
      const values: unknown[] = [];
      const param = (value: unknown) => {
        values.push(value);
        return `$${values.length}`;
      };
      const where = [`game_id = ${param(filter.game_id)}`, `purpose = ANY(${param(filter.purposes)}::text[])`];
      if (filter.item_id !== undefined) where.push(`item_id = ${param(filter.item_id)}`);
      if (filter.player_id !== undefined) where.push(`player_id = ${param(filter.player_id)}`);
      if (filter.created_from !== undefined) where.push(`created_at >= ${param(filter.created_from)}`);
      if (filter.created_to !== undefined) where.push(`created_at < ${param(filter.created_to)}`);
      if (filter.states !== undefined) where.push(`${stateAt(param(plan.now))} = ANY(${param(filter.states)}::text[])`);
      const condition = where.join(" AND ");
      const [count] = await query(tx, `SELECT count(*)::int AS total FROM play.shares WHERE ${condition}`, values);
      const limit = param(plan.limit);
      const offset = param(plan.offset);
      const rows = await query(
        tx,
        `SELECT ${COLUMNS} FROM play.shares WHERE ${condition} ORDER BY ${listOrder(plan.sort)} LIMIT ${limit} OFFSET ${offset}`,
        values,
      );
      return { rows: rows.map(shareOf), total: Number(count?.total ?? 0) };
    },
  };
}
