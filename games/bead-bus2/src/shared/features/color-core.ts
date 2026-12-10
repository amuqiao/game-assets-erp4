// 「一色一列」的结算核心（B2-0006 §4、B2-0007 §2）：把车队按颜色排成每色一列，于是「发某色的下一辆车」就是发那一列
// 的队首。剥层排序与难度上限估计都用它逐车模拟 A3，不需要先定分列。车位数 D 照常是核心的参数。
import { Board, type CarSpec, type Geometry } from "../core/rules/board.ts";
import { RuleCore } from "../core/rules/core.ts";

export interface ColorCore {
  readonly core: RuleCore;
  /** 每列（即每色，按 `geometry.colorKeys` 的编号）的车，按发车先后。 */
  readonly queues: readonly (readonly CarSpec[])[];
}

/**
 * 每色一列；`order` 给出同色车的先后（默认座位少的先发，B2-0007 §2.1 ①）。车队里每种颜色都须在格网里出现，
 * 格网的每种颜色也都须有车（守恒由调用方保证）。
 */
export function colorCore(
  geometry: Geometry,
  fleet: readonly CarSpec[],
  docks: number,
  order: (a: CarSpec, b: CarSpec) => number = (a, b) => a.seats - b.seats,
): ColorCore {
  const queues: CarSpec[][] = geometry.colorKeys.map(() => []);
  for (const car of fleet) (queues[geometry.colorIndex(car.color)] as CarSpec[]).push(car);
  queues.forEach((q, i) => {
    if (q.length === 0) throw new RangeError(`colour ${geometry.colorKeys[i]} has beads but no car`);
    q.sort(order);
  });
  return { core: new RuleCore(new Board(geometry, queues), { docks }), queues };
}

/** 本次结算里刚发出的车（等待序列的最后一辆）锁到的珠子数：用来判「立即坐满」。 */
export function dispatchProbe(
  core: RuleCore,
  s: Uint8Array,
  col: number,
  dst: Uint8Array,
): { readonly locks: number; readonly own: number } {
  const last = core.waitingCount(s, 0);
  let own = 0;
  const locks = core.dispatchInto(s, 0, col, dst, 0, {
    lock(slot) {
      if (slot === last) own++;
    },
  });
  return { locks, own };
}
