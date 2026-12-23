// 生图、生音共用的采购台账（calls、evidence、evidence_pins、settings）的下线清点与清除（ADR-0043 §8）：两个模块的
// 表结构相同，只有 schema 与媒体对象列名不同。只删自己行里记着的对象键：两个模块共用 `evidence/<游戏 id>/` 前缀，
// 各自的证据由 uuid 区分，整前缀的残留由下线的残留检查兜住。

import type { Tx } from "../db/tx.ts";
import { stateOf } from "../db/tx-state.ts";
import type { GameData, GameDataCost } from "../module/game-data.ts";
import type { ObjectStorage } from "../storage/object-storage.ts";
import { countGameRows, deleteGameRows, type GameRowsTable } from "./game-rows.ts";

export interface PurchaseLedger {
  /** 模块名，也是它的 schema 名（`images`、`audio`）。 */
  readonly schema: "images" | "audio";
  /** `calls` 表里媒体对象键的列名。 */
  readonly objectColumn: "image_key" | "audio_key";
  readonly after: readonly string[];
  readonly storage: Pick<ObjectStorage, "delete">;
}

async function objectKeys(tx: Tx, gameId: string, ledger: PurchaseLedger): Promise<string[]> {
  const s = ledger.schema;
  const result = await stateOf(tx).client.query(
    `SELECT k FROM (
       SELECT ${ledger.objectColumn} AS k FROM ${s}.calls WHERE game_id = $1
       UNION SELECT response_key FROM ${s}.calls WHERE game_id = $1
       UNION SELECT object_key FROM ${s}.evidence WHERE game_id = $1
     ) q WHERE k IS NOT NULL ORDER BY k`,
    [gameId],
  );
  return (result.rows as { k: string }[]).map((r) => r.k);
}

async function spent(tx: Tx, gameId: string, schema: string): Promise<GameDataCost | null> {
  const client = stateOf(tx).client;
  const micros = await client.query(
    `SELECT e.key AS currency, sum(e.value::bigint)::float8 AS amount
       FROM ${schema}.calls c, jsonb_each_text(c.cost -> 'micros') e
      WHERE c.game_id = $1 AND c.cost IS NOT NULL GROUP BY e.key ORDER BY e.key`,
    [gameId],
  );
  const pending = await client.query(
    `SELECT count(*)::int AS n FROM ${schema}.calls WHERE game_id = $1 AND cost ->> 'status' = 'PENDING'`,
    [gameId],
  );
  const rows = micros.rows as { currency: string; amount: number }[];
  const unknown = (pending.rows[0] as { n: number }).n > 0;
  if (rows.length === 0 && !unknown) return null;
  return {
    status: unknown ? "PENDING" : "CONFIRMED",
    micros: Object.fromEntries(rows.map((r) => [r.currency, r.amount])),
  };
}

export function purchaseGameData(ledger: PurchaseLedger): GameData {
  const s = ledger.schema;
  const tables: readonly GameRowsTable[] = [
    { table: `${s}.evidence_pins`, where: `evidence_id IN (SELECT id FROM ${s}.evidence WHERE game_id = $1)` },
    { table: `${s}.evidence` },
    { table: `${s}.calls` },
    { table: `${s}.settings` },
  ];
  return {
    owner: ledger.schema,
    after: ledger.after,
    async inventory(tx, gameId) {
      const sizes = await stateOf(tx).client.query(
        `SELECT coalesce(sum(size_bytes), 0)::float8 AS bytes FROM ${s}.evidence WHERE game_id = $1`,
        [gameId],
      );
      return {
        rows: await countGameRows(tx, gameId, tables),
        objects: (await objectKeys(tx, gameId, ledger)).length,
        bytes: (sizes.rows[0] as { bytes: number }).bytes,
        cost: await spent(tx, gameId, s),
      };
    },
    async purge(tx, gameId) {
      // 先删对象再删行：对象删除可重复，事务回滚后重跑仍能从行里找到键。
      for (const key of await objectKeys(tx, gameId, ledger)) await ledger.storage.delete(key);
      await deleteGameRows(tx, gameId, tables);
    },
  };
}
