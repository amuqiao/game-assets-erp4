// api 启动时登记代码里的游戏（ADR-0043 §8）：新游戏记首次时间，已有的刷新显示名与最近时间。已登记而代码里不再声明
// 的游戏处于待下线：它的行不动，产品不进产品计划（同步只遍历代码里的游戏）。
import type { FrozenRegistry, Tx } from "@erp4/platform";
import type { GameRegistrations } from "./game-ports.ts";

export async function registerGames(
  tx: Tx,
  deps: { readonly registry: Pick<FrozenRegistry, "games">; readonly games: GameRegistrations },
  now: Date,
): Promise<void> {
  await deps.games.see(
    tx,
    deps.registry.games.map((g) => ({ id: g.id, title: g.title })),
    now,
  );
}
