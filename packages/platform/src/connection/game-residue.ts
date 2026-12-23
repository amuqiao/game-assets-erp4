// 下线后的残留检查（ADR-0043 §8）：列出每张带 `game_id` 列的表里这个游戏还剩多少行。表名取自 information_schema，
// 不靠模块各自登记，新模块加了带 `game_id` 的表也不会漏过去。DBOS 的 `dbos` schema 不在此列（它的记录由 jobs 模块
// 经 DBOS 自己的接口清除并核对）。

import type { Tx } from "../db/tx.ts";
import { stateOf } from "../db/tx-state.ts";

export interface GameResidue {
  /** `schema.table`。 */
  readonly table: string;
  readonly rows: number;
}

export async function residualGameRows(tx: Tx, gameId: string): Promise<GameResidue[]> {
  const client = stateOf(tx).client;
  const tables = await client.query(
    `SELECT c.table_schema AS schema, c.table_name AS name
       FROM information_schema.columns c
       JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
      WHERE c.column_name = 'game_id' AND t.table_type = 'BASE TABLE'
        AND c.table_schema NOT IN ('pg_catalog', 'information_schema', 'dbos')
      ORDER BY c.table_schema, c.table_name`,
  );
  const found: GameResidue[] = [];
  for (const { schema, name } of tables.rows as { schema: string; name: string }[]) {
    const quoted = `"${schema.replaceAll('"', '""')}"."${name.replaceAll('"', '""')}"`;
    const counted = await client.query(`SELECT count(*)::int AS n FROM ${quoted} WHERE game_id = $1`, [gameId]);
    const rows = (counted.rows[0] as { n: number }).n;
    if (rows > 0) found.push({ table: `${schema}.${name}`, rows });
  }
  return found;
}
