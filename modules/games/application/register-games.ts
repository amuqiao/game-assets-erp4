// api 启动时登记代码里的游戏（ADR-0043 §8）：新游戏记首次时间，已有的刷新显示名与最近时间。已登记而代码里不再声明
// 的游戏处于待下线：它的行不动，产品不进产品计划（同步只遍历代码里的游戏）。
import { AppError, type FrozenRegistry, type Tx } from "@erp4/platform";
import { GAME_RETIRE_JOB_TYPE } from "../contract/retirement.ts";
import type { GameRegistrations } from "./game-ports.ts";
import type { RetireJobs } from "./retirement.ts";

export async function registerGames(
  tx: Tx,
  deps: {
    readonly registry: Pick<FrozenRegistry, "games">;
    readonly games: GameRegistrations;
    readonly jobs: Pick<RetireJobs, "listJobs">;
  },
  now: Date,
): Promise<void> {
  // 与下线准入、分段清理共用登记行锁，先锁再读取持久化 Job，避免旧进程误删新游戏。
  for (const game of [...deps.registry.games].sort((a, b) => a.id.localeCompare(b.id))) {
    await deps.games.find(tx, game.id, "UPDATE");
    const retiring = await deps.jobs.listJobs(
      tx,
      {
        game_id: null,
        types: [GAME_RETIRE_JOB_TYPE],
        states: ["QUEUED", "RUNNING"],
        target_kind: "GAME",
        target_id: game.id,
        target_action: "retire",
      },
      [],
      { offset: 0, limit: 1 },
    );
    if (retiring.total > 0) throw new AppError("GAME_RETIREMENT_RUNNING", { detail: game.id });
    await deps.games.see(tx, [{ id: game.id, title: game.title }], now);
  }
}
