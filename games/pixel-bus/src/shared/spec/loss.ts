// 损失、缺口与步长（B2-0008 §5、B2-0007 §4）。
//   d = max(0, |p̂ − t| − ε) ÷ s（ε、s 取自难度模型）；L = d（加难的到达与候选排序）；命中另由精测 p̂ 是否落在规格区间判（server/make/pick.ts，B2-0008 §5）。方向：p̂ > t 偏易，p̂ < t 偏难（胜率越高越易）。
//   模拟类读数按局数跑完，没有「未知」。
//   缺口 g = min(1, L ÷ L_base)，L_base = 0 时为 0（基础关已到达，不加难）；步长 k = clamp(⌈g · k_max⌉, 1, k_max)。
import type { ResolvedDifficulty } from "./types.ts";

export type Direction = "on" | "easy" | "hard";

export interface Loss {
  /** 损失 L（= 归一距离 d）。 */
  readonly loss: number;
  /** 估计的 L2 胜率 p̂。 */
  readonly value: number;
  /** 目标点 t。 */
  readonly target: number;
  readonly direction: Direction;
  /** L = 0（到达目标点 ± ε）；精测的命中另按区间判，见 `preciseLoss`。 */
  readonly hit: boolean;
}

/** 浮点比较的余量：|p̂ − t| − ε 在边界上可能差一个舍入。 */
const EPS = 1e-9;

/** p̂ 到目标点 t 的损失。 */
export function lossOf(value: number, target: number, spec: Pick<ResolvedDifficulty, "tolerance" | "scale">): Loss {
  const over = Math.abs(value - target) - spec.tolerance;
  const distance = over > EPS ? over / spec.scale : 0;
  // 去掉浮点尾差（1e-9 以下），让「持平」与「到达」的比较稳定。
  const loss = Math.round(distance * 1e9) / 1e9;
  const direction: Direction = loss === 0 ? "on" : value > target ? "easy" : "hard";
  return { loss, value, target, direction, hit: loss === 0 };
}

/** 总缺口 g = min(1, L ÷ L_base)；L_base = 0 为 0。 */
export const gapOf = (loss: number, baseLoss: number): number => (baseLoss <= 0 ? 0 : Math.min(1, loss / baseLoss));

/** 步长 k = clamp(⌈g · k_max⌉, 1, k_max)。 */
export function stepSize(gap: number, kMax: number): number {
  if (!Number.isSafeInteger(kMax) || kMax < 1) throw new RangeError(`k_max must be ≥ 1, got ${kMax}`);
  return Math.min(kMax, Math.max(1, Math.ceil(gap * kMax)));
}

/** 要把 L2 胜率往哪边推：−1 = 压低（偏易时），+1 = 抬高（偏难时），0 = 已到。 */
export const pushOf = (direction: Direction): number => (direction === "easy" ? -1 : direction === "hard" ? 1 : 0);
