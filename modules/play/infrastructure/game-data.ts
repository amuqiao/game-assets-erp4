// What play keeps per game, counted and removed when a game retires (ADR-0043 §8): the game's play shares (referrers of items, purged first).
import { EMPTY_GAME_DATA, type GameData } from "@erp4/platform";
import { countGameRows, deleteGameRows, type GameRowsTable } from "@erp4/platform/connection";

const TABLES: readonly GameRowsTable[] = [{ table: "play.shares" }];

export function playGameData(): GameData {
  return {
    owner: "play",
    after: [],
    async inventory(tx, gameId) {
      return { ...EMPTY_GAME_DATA, rows: await countGameRows(tx, gameId, TABLES) };
    },
    async purge(tx, gameId) {
      await deleteGameRows(tx, gameId, TABLES);
    },
  };
}
