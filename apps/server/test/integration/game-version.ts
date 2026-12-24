import { packageVersion } from "../../host/game-code.ts";
import { GAMES } from "../../host/index.ts";

// 仅在测试进程内声明的游戏没有磁盘包。
export const testGameVersion = (id: string) =>
  GAMES.some((game) => game.id === id) ? packageVersion(id) : `fixture:${id}`;
