// What schedules keeps per game, counted and removed when a game retires (ADR-0043 §8): the game's schedules and their runs (purged first: nothing submits new Jobs for a retiring game).
import { EMPTY_GAME_DATA, type GameData } from "@erp4/platform";
import { countGameRows, deleteGameRows, type GameRowsTable } from "@erp4/platform/connection";

const TABLES: readonly GameRowsTable[] = [
  { table: "schedules.runs", where: "schedule_id IN (SELECT id FROM schedules.schedules WHERE game_id = $1)" },
  { table: "schedules.schedules" },
];

export function schedulesGameData(): GameData {
  return {
    owner: "schedules",
    after: [],
    async inventory(tx, gameId) {
      return { ...EMPTY_GAME_DATA, rows: await countGameRows(tx, gameId, TABLES) };
    },
    async purge(tx, gameId) {
      await deleteGameRows(tx, gameId, TABLES);
    },
  };
}
