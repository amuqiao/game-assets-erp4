// D2 的距离谓词与小算法（B2-0002 §2）：A2 选车位（colDock）、A1 出口比较（exitDock）、A4 重排（SplitMix64 洗牌）。
// 全是整数运算，两端结果一致（ADR-0028 §2）。A1 寻路与 A3 锁定在结算核心 `core.ts` 里（要用增量距离场）。
import { SplitMix64 } from "../random.ts";

/** 物理车位数：0–4 开局开放，5 号是第六车位（D2-14）。 */
export const DOCK_SLOTS = 6;

/** colDock(col, d)：n 列居中、6 个车位等间距时，列 `col` 到车位 `d` 的距离（半间距为单位，D2:153）。 */
export function colDock(col: number, columns: number, dock: number): number {
  return Math.abs(2 * col + 6 - columns - 2 * dock);
}

/** exitDock(c, d)：底行出口列 `c`（画宽 W）与车位 `d` 按比例位置的距离（D2:154）。 */
export function exitDock(c: number, width: number, dock: number): number {
  return Math.abs((2 * c + 1) * 12 - (2 * dock + 1) * 2 * width);
}

/** A2 单车选车位：`free` 里 colDock 最小者，同距取号小（D2:282-290）；`free` 为空是调用方的错误。 */
export function chooseDock(col: number, columns: number, free: readonly number[]): number {
  let best = -1;
  let bestDistance = 0;
  for (const dock of free) {
    const distance = colDock(col, columns, dock);
    if (best < 0 || distance < bestDistance || (distance === bestDistance && dock < best)) {
      best = dock;
      bestDistance = distance;
    }
  }
  if (best < 0) throw new Error("chooseDock: no free dock");
  return best;
}

const MASK = (1n << 64n) - 1n;
const GOLDEN = 0x9e3779b97f4a7c15n;

/** A4 的种子：`levelSeed XOR (shufflesDone × 黄金数)`，按 2^64 取模（D2:306-321）。 */
export function shuffleSeed(levelSeed: bigint, shufflesDone: number): bigint {
  return (levelSeed ^ ((BigInt(shufflesDone) * GOLDEN) & MASK)) & MASK;
}

/** A4 Fisher–Yates：i 从 |Q|−1 降到 1，j = next() mod (i+1)，交换 Q[i] 与 Q[j]。 */
export function fisherYates<T>(items: readonly T[], seed: bigint): T[] {
  const q = [...items];
  const rng = new SplitMix64(seed);
  for (let i = q.length - 1; i >= 1; i--) {
    const j = rng.below(i + 1);
    const t = q[i] as T;
    q[i] = q[j] as T;
    q[j] = t;
  }
  return q;
}
