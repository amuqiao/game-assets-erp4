// 难度尺子的数据与普通函数（B2-0008 §7，ADR-0027 §9）：难度模型 = 模拟玩家 + 用该玩家切出的难度区间 + 局数（快测 /
// 加测 / 精测），加上由精测精度决定的容差 ε 与损失尺度 s。登记表 `difficulty_ruler` 在服务端，项是精测读数，这些参数是
// 项的 `meta`（纯数据）；build 的快测与加测（指南针）、measure 的精测（裁判）按同一个名字取到同一份 meta。对局执行器
// （逐局子流、强制步也消耗均匀数、公共随机数、提前判负）固定在 `Player`，这里只按玩家参数造策略。
import type { SizeKey } from "../sizes.ts";
import { type PlayerModel, type PlayerPolicy, PolicyCache } from "../solver/players.ts";
import type { Interval } from "../spec/types.ts";

/** 按尺寸的指南针计划：快测与加测局数、是否序贯、每候选评估上限的默认值。 */
export interface QuickPlan {
  readonly quick: number;
  readonly extra: number;
  readonly sequential: boolean;
  readonly evaluations: number;
}

/** 模拟玩家的参数：前瞻步数 k、选择温度 τ、空车位权重 λ。 */
export interface DifficultyPlayer {
  readonly depth: 1 | 2;
  readonly temperature: number;
  readonly free_dock_weight: number;
}

/** 难度尺子的 `meta`：只放数据，两端都能读。 */
export interface DifficultyMeta {
  readonly player: DifficultyPlayer;
  /** 用这个玩家切出的难度区间（两位小数，闭区间）。 */
  readonly tiers: Readonly<Record<string, Interval>>;
  /** 容差 ε。 */
  readonly tolerance: number;
  /** 损失尺度 s。 */
  readonly scale: number;
  readonly games: { readonly quick: number; readonly extra: number; readonly precise: number };
  /** 指南针计划：`sizes` 里没列的尺寸用 `default`。 */
  readonly plans: { readonly default: QuickPlan; readonly sizes: Readonly<Partial<Record<SizeKey, QuickPlan>>> };
}

/** 骨架按名取出的难度尺子（服务端登记项满足这个形状）；共用代码只读身份与 meta。 */
export interface DifficultyRuler {
  readonly key: string;
  readonly version: number;
  readonly title: string;
  readonly meta: DifficultyMeta;
}

export const quickPlan = (meta: DifficultyMeta, size: SizeKey): QuickPlan =>
  meta.plans.sizes[size] ?? meta.plans.default;

const playerModel = (p: DifficultyPlayer, depth: 1 | 2): PlayerModel => ({
  depth,
  tau: p.temperature,
  lambda: p.free_dock_weight,
});

/** 指南针与裁判共用的玩家；每次调用新建实例（策略缓存按实例隔离）。 */
export const policyFor = (p: DifficultyPlayer, meanSeats: number): PlayerPolicy =>
  new PolicyCache(playerModel(p, p.depth), meanSeats);

/** 同族、同 τ 与 λ、前瞻少一步的玩家，只在精测里记录，不参与判定。 */
export function siblingFor(p: DifficultyPlayer, meanSeats: number): PlayerPolicy {
  if (p.depth === 1) throw new RangeError("a depth-1 player has no sibling");
  return new PolicyCache(playerModel(p, 1), meanSeats);
}
