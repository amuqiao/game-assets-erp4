// 游戏级生命周期的接口形状与常量（G16、G17，ADR-0043 §8）。
import { CostSchema } from "@erp4/jobs";
import { z } from "zod";

export const GAME_RETIRE_JOB_TYPE = "games.retire";
export const GAME_UPGRADE_JOB_TYPE = "games.upgrade";

/** 一个模块在这个游戏里要清的数据（行数、对象数、字节数）。 */
export const GameRetirementModule = z
  .strictObject({
    module: z.string().meta({ description: "登记清除的模块名，按清除顺序" }),
    rows: z.int().min(0),
    objects: z.int().min(0),
    bytes: z.int().min(0),
  })
  .meta({ id: "GameRetirementModule" });

/** G16：待下线的游戏与它的清除计划（读取时现算；摘要不含计数）。 */
export const GameRetirement = z
  .strictObject({
    game_id: z.string(),
    title: z.string(),
    first_seen_at: z.iso.datetime(),
    last_seen_at: z.iso.datetime(),
    modules: z.array(GameRetirementModule),
    cost: CostSchema.nullable().meta({ description: "将随之删除的生图、生音累计费用；没有花费记录为 null" }),
    plan_digest: z.string().meta({ description: "G17 确认时带上" }),
  })
  .meta({ id: "GameRetirement" });

/** G17 的请求体。 */
export const GameRetirementApplication = z
  .strictObject({ plan_digest: z.string().meta({ description: "G16 该游戏的 plan_digest" }) })
  .meta({ id: "GameRetirementApplication" });

/** `games.retire` Job 的结果：实际清除的清单。 */
export const GameRetireResult = z.strictObject({
  plan_digest: z.string(),
  modules: z.array(GameRetirementModule),
});

/** `games.upgrade` Job 的结果。 */
export const GameUpgradeResult = z.strictObject({ upgrade_id: z.string() });

export type GameRetirementView = z.output<typeof GameRetirement>;
export type GameRetireResultValue = z.output<typeof GameRetireResult>;
