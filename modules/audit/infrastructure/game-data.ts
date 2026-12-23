// What audit keeps per game, counted and removed when a game retires (ADR-0043 §8): the game's audit records and retention setting (ADR-0021 §4).
import { EMPTY_GAME_DATA, type GameData } from "@erp4/platform";
import { countGameRows, deleteGameRows, type GameRowsTable } from "@erp4/platform/connection";

const TABLES: readonly GameRowsTable[] = [{ table: "audit.settings" }, { table: "audit.records" }];

export function auditGameData(): GameData {
  return {
    owner: "audit",
    after: ["albums", "audio", "games", "images", "items", "play", "schedules", "texts"],
    async inventory(tx, gameId) {
      return { ...EMPTY_GAME_DATA, rows: await countGameRows(tx, gameId, TABLES) };
    },
    async purge(tx, gameId) {
      await deleteGameRows(tx, gameId, TABLES);
    },
  };
}
