// What texts keeps per game, counted and removed when a game retires (ADR-0043 §8): the game's text provider setting.
import { EMPTY_GAME_DATA, type GameData } from "@erp4/platform";
import { countGameRows, deleteGameRows, type GameRowsTable } from "@erp4/platform/connection";

const TABLES: readonly GameRowsTable[] = [{ table: "texts.settings" }];

export function textsGameData(): GameData {
  return {
    owner: "texts",
    after: [],
    async inventory(tx, gameId) {
      return { ...EMPTY_GAME_DATA, rows: await countGameRows(tx, gameId, TABLES) };
    },
    async purge(tx, gameId) {
      await deleteGameRows(tx, gameId, TABLES);
    },
  };
}
