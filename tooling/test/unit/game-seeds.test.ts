// `erp4 dev seed` 的清单（apps/cli/src/seed.ts，ADR-0038 §4）与 host 的 `GAMES` 一致：每个登记的游戏都有种子，清单里
// 没有多余的游戏。apps/cli 不能 import host，所以核对放在 tooling（它同时依赖两边）。
import { GAME_SEEDS } from "@erp4/cli/seed";
import { GAMES } from "@erp4/server/host";
import { expect, test } from "vitest";

test("the seed manifest lists exactly the games the host registers", () => {
  expect(Object.keys(GAME_SEEDS).sort()).toEqual(GAMES.map((game) => game.id).sort());
});
