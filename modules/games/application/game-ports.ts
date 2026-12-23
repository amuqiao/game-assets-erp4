// 游戏级生命周期的端口（ADR-0043 §8）：游戏登记、升级台账与残留扫描，SQL 在 infrastructure/game-registrations.ts。
import type { Tx } from "@erp4/platform";

export interface GameRow {
  readonly id: string;
  readonly title: string;
  readonly first_seen_at: Date;
  readonly last_seen_at: Date;
}

export interface UpgradeRow {
  readonly game_id: string;
  readonly upgrade_id: string;
  readonly digest: string;
  readonly job_id: string;
  readonly submitted_at: Date;
  readonly succeeded_at: Date | null;
}

export interface GameRegistrations {
  /** 登记或刷新代码里的游戏：新游戏记首次时间，已有的刷新显示名与严格递增的最近时间。 */
  see(tx: Tx, games: readonly { readonly id: string; readonly title: string }[], now: Date): Promise<void>;
  list(tx: Tx): Promise<GameRow[]>;
  /** 一行；`lock` 时 FOR UPDATE，与下线的确认、执行串行。 */
  find(tx: Tx, gameId: string, lock?: "UPDATE"): Promise<GameRow | null>;
  remove(tx: Tx, gameId: string): Promise<void>;
}

export interface UpgradeLedger {
  /** 串行化一个游戏的升级提交与成功登记，到事务结束。 */
  lock(tx: Tx, gameId: string): Promise<void>;
  list(tx: Tx, gameId: string): Promise<UpgradeRow[]>;
  /** 记下一次提交；同一升级已有的行被替换（摘要变了的重新提交）。 */
  put(tx: Tx, row: Omit<UpgradeRow, "succeeded_at">): Promise<void>;
  /** 成功事务登记；只在行仍是这个 Job 与摘要时生效，返回是否生效。 */
  markSucceeded(tx: Tx, gameId: string, upgradeId: string, jobId: string, now: Date): Promise<boolean>;
}

/** 下线后的残留检查（只读）。 */
export interface ResidueScan {
  /** 全部带 `game_id` 的表里这个游戏还剩的行，`schema.table` 与行数。 */
  rows(tx: Tx, gameId: string): Promise<{ readonly table: string; readonly rows: number }[]>;
  /** 对象前缀下还剩的对象键。 */
  objects(prefix: string): Promise<string[]>;
  /** 删除对象前缀下的全部对象；只在各模块的行都已删除之后调用，此时前缀下只剩无行记录的孤儿。 */
  sweep(prefix: string): Promise<number>;
}
