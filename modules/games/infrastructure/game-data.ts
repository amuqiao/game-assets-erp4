// games 模块的游戏数据（ADR-0043 §8）：产品登记、产品计划、变更记录与升级台账。游戏登记行 `games.games` 不在这里：
// 它由下线 Job 的成功事务最后删除。件、册引用产品登记，所以排在它们之后。
import { EMPTY_GAME_DATA, type GameData } from "@erp4/platform";
import { countGameRows, deleteGameRows, type GameRowsTable } from "@erp4/platform/connection";

const TABLES: readonly GameRowsTable[] = [
  { table: "games.upgrades" },
  { table: "games.product_changes" },
  { table: "games.product_plans" },
  { table: "games.products" },
];

export function gamesGameData(): GameData {
  return {
    owner: "games",
    after: ["albums", "items", "play", "schedules"],
    async inventory(tx, gameId) {
      return { ...EMPTY_GAME_DATA, rows: await countGameRows(tx, gameId, TABLES) };
    },
    async purge(tx, gameId) {
      await deleteGameRows(tx, gameId, TABLES);
    },
  };
}
