// 游戏级生命周期的两个平台 Job 类型（ADR-0043 §8）：`games.retire`（下线，对象动作，全局并发 1，自身不属于任何游戏）
// 与 `games.upgrade`（数据升级，对象动作，只由启动与上一个升级的成功事务提交，用户不能直接提交）。
import { defineJob, defineQueue } from "@erp4/jobs";
import { z } from "zod";
import { commitRetire, executeRetire, type RetireDeps, type RetireParams } from "../application/retirement.ts";
import { commitUpgrade, executeUpgrade, type UpgradeDeps, type UpgradeParams } from "../application/upgrades.ts";
import {
  GAME_RETIRE_JOB_TYPE,
  GAME_UPGRADE_JOB_TYPE,
  GameRetireResult,
  GameUpgradeResult,
} from "../contract/retirement.ts";

export const RETIRE_QUEUE = defineQueue({ name: "games.retire", globalConcurrency: 1 });
export const UPGRADE_QUEUE = defineQueue({ name: "games.upgrade", globalConcurrency: 1 });

const RetireJobParams = z.strictObject({
  game_id: z.string().meta({ title: "游戏" }),
  plan_digest: z.string().meta({ title: "计划摘要" }),
});

const UpgradeJobParams = z.strictObject({
  upgrade_id: z.string().meta({ title: "升级" }),
  digest: z.string().meta({ title: "声明摘要" }),
});

export function gamesJobTypes(deps: { readonly retire: RetireDeps; readonly upgrade: UpgradeDeps }) {
  const retire = defineJob({
    type: GAME_RETIRE_JOB_TYPE,
    title: "游戏下线",
    description: "取消该游戏未结束的 Job，按模块清除它的全部数据，做残留检查后删除登记",
    visibility: "PUBLIC",
    kind: "OBJECT_ACTION",
    execution: "LEAF",
    params: RetireJobParams,
    result: GameRetireResult,
    errors: ["GAME_NOT_FOUND", "GAME_NOT_RETIRED", "GAME_RETIREMENT_STALE", "GAME_RETIRE_RESIDUE"],
    queue: RETIRE_QUEUE.name,
    execute: (ctx, params) => executeRetire(ctx, deps.retire, params as RetireParams),
    commit: async (tx, success) => {
      await commitRetire(tx, deps.retire, (success.params as RetireParams).game_id, success.result);
      return { result: success.result };
    },
  });
  const upgrade = defineJob({
    type: GAME_UPGRADE_JOB_TYPE,
    title: "游戏数据升级",
    description: "执行游戏声明里的一个数据升级步骤，成功后记台账并提交下一个",
    visibility: "PUBLIC",
    kind: "OBJECT_ACTION",
    execution: "LEAF",
    params: UpgradeJobParams,
    result: GameUpgradeResult,
    errors: ["GAME_UPGRADE_CHANGED"],
    queue: UPGRADE_QUEUE.name,
    execute: (ctx, params) => executeUpgrade(ctx, deps.upgrade, params as UpgradeParams),
    commit: async (tx, success) => {
      if (success.game_id === null) throw new Error("A games.upgrade Job was admitted without a game");
      await commitUpgrade(tx, deps.upgrade, success.game_id, success.params as UpgradeParams, success.job_id);
      return { result: success.result };
    },
  });
  return { types: [retire, upgrade], queues: [RETIRE_QUEUE, UPGRADE_QUEUE] };
}
