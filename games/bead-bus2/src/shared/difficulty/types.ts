// 难度模型 DifficultyModel（B2-0008 §7）：模拟玩家 + 用该玩家切出的难度区间 + 局数（快测 / 加测 / 精测），加上由精测
// 精度决定的容差 ε 与损失尺度 s。按名登记的不可变对象；build 的快测与加测（指南针）、measure 的精测（裁判）按同一个
// 名字取到同一个定义。对局执行器（逐局子流、强制步也消耗均匀数、公共随机数、提前判负）固定在 `Player`，模型只提供策略。
import type { SizeKey } from "../sizes.ts";
import type { PlayerPolicy } from "../solver/players.ts";
import type { Interval } from "../spec/types.ts";

/** 按尺寸的指南针计划：快测与加测局数、是否序贯、每候选评估上限的默认值。 */
export interface QuickPlan {
  readonly quick: number;
  readonly extra: number;
  readonly sequential: boolean;
  readonly evaluations: number;
}

export interface DifficultyModel {
  /** 登记名、版本与中文名（服务端登记表 `difficulty_model` 的项字段）。 */
  readonly key: string;
  readonly version: number;
  readonly title: string;
  readonly player: { readonly depth: 1 | 2; readonly temperature: number; readonly free_dock_weight: number };
  /** 用这个玩家切出的难度区间（两位小数，闭区间）。 */
  readonly tiers: Readonly<Record<string, Interval>>;
  /** 容差 ε。 */
  readonly tolerance: number;
  /** 损失尺度 s。 */
  readonly scale: number;
  readonly games: { readonly quick: number; readonly extra: number; readonly precise: number };
  quickPlan(size: SizeKey): QuickPlan;
  /** 指南针与裁判共用的玩家；每次调用新建实例（策略缓存按实例隔离）。 */
  createPolicy(meanSeats: number): PlayerPolicy;
  /** 同族、同 τ、前瞻少一步的玩家，只在精测里记录，不参与判定。 */
  createSibling(meanSeats: number): PlayerPolicy;
}
