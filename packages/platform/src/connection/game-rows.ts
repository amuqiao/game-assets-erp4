// The per-game rows of a module's schema, counted and deleted from one declaration (ADR-0043 §8 `gameData`): a table
// whose own rows carry `game_id`, or a child table reached through a parent that does. Names and fragments are
// constants of the module's code, never input; `$1` is the game id.
import type { Tx } from "../db/tx.ts";
import { stateOf } from "../db/tx-state.ts";

export interface GameRowsTable {
  /** `schema.table`. */
  readonly table: string;
  /** The condition selecting the game's rows; defaults to `game_id = $1`. */
  readonly where?: string;
}

const whereOf = (t: GameRowsTable) => t.where ?? "game_id = $1";

/** Rows of the game across `tables`. */
export async function countGameRows(tx: Tx, gameId: string, tables: readonly GameRowsTable[]): Promise<number> {
  let total = 0;
  for (const t of tables) {
    const result = await stateOf(tx).client.query(`SELECT count(*)::int AS n FROM ${t.table} WHERE ${whereOf(t)}`, [
      gameId,
    ]);
    total += (result.rows[0] as { n: number }).n;
  }
  return total;
}

/** Deletes the game's rows table by table, in the order given (children before their parents). */
export async function deleteGameRows(tx: Tx, gameId: string, tables: readonly GameRowsTable[]): Promise<void> {
  for (const t of tables) await stateOf(tx).client.query(`DELETE FROM ${t.table} WHERE ${whereOf(t)}`, [gameId]);
}
