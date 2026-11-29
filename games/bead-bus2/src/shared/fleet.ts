// 车队派生（B2-0006 §2 ① 第 3 步、B2-0008 §1）：给定车数 T，从每色珠子数推出一支车队。
//   先给每色 ⌈b/hi⌉ 辆；余下的车逐辆给「理想份额 b·T/B 减已分辆数」最大的颜色（同分取颜色键小），且不超过 ⌊b/lo⌋；
//   每色座位均分、相差 ≤ 1。于是每色座位和 = 珠子数，每辆车的座位都在硬区间 [lo, hi] 内（hi ≤ 12）。
// 只做整数组合计算，不搜索；T 是否可行（落在 [Σ⌈b/hi⌉, Σ⌊b/lo⌋] 里）由可行车数区间先判定，这里不可行即抛错。
// 变体（出关改进，B2-0006 实现修订）：给出 `heavy` 颜色时，先把它们依次提到能拆的最多辆（⌊b/lo⌋，车数用完为止），
// 余下的车再按上面的份额分；座位仍是每色均分。被别色挡住的颜色拆成更多、更小的车，才有足够多的车同时等珠子。
import { SEAT_MAX } from "./limits.ts";
import type { CarSpec } from "./rules/board.ts";
import type { Span } from "./tiers.ts";

/** 每色珠子数（颜色键 → 颜色数）。 */
export type BeadCounts = Readonly<Record<string, number>>;

/** 行字符串里每色的珠子数（`.` 为空格）。 */
export function beadCounts(rows: readonly string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const row of rows) for (const ch of row) if (ch !== ".") counts[ch] = (counts[ch] ?? 0) + 1;
  return counts;
}

/**
 * 车数为 `cars` 的车队：颜色键升序，同色内座位多的在前（排列顺序由搜索的洗牌决定，这里只给内容）。
 * `heavy`：依次先拆到最多辆的颜色（缺省为空，即只按份额分）。
 */
export function deriveFleet(beads: BeadCounts, cars: number, seats: Span, heavy: readonly string[] = []): CarSpec[] {
  if (!Number.isSafeInteger(seats.min) || seats.min < 1 || seats.max < seats.min || seats.max > SEAT_MAX)
    throw new RangeError(`seats ${seats.min}–${seats.max} is not a seat range within 1–${SEAT_MAX}`);
  const keys = Object.keys(beads).sort();
  if (keys.length === 0) throw new RangeError("no beads");
  const counts = keys.map((k) => beads[k] as number);
  for (const b of counts) if (!Number.isSafeInteger(b) || b < 1) throw new RangeError(`bead count ${b} is not ≥ 1`);
  const total = counts.reduce((sum, b) => sum + b, 0);
  const lo = counts.map((b) => Math.ceil(b / seats.max));
  const hi = counts.map((b) => Math.floor(b / seats.min));
  const n = [...lo];
  let given = n.reduce((sum, x) => sum + x, 0);
  if (
    !Number.isSafeInteger(cars) ||
    cars < given ||
    cars > hi.reduce((sum, x) => sum + x, 0) ||
    lo.some((x, i) => x > (hi[i] as number))
  )
    throw new RangeError(`${cars} cars cannot carry these beads with ${seats.min}–${seats.max} seats`);
  for (const color of heavy) {
    const i = keys.indexOf(color);
    if (i < 0) throw new RangeError(`heavy colour ${color} has no beads`);
    const add = Math.min((hi[i] as number) - (n[i] as number), cars - given);
    n[i] = (n[i] as number) + add;
    given += add;
  }
  while (given < cars) {
    // 份额差 b·T/B − n 的比较用整数：b·T − n·B。
    let best = -1;
    let bestGap = 0;
    for (let i = 0; i < keys.length; i++) {
      if ((n[i] as number) >= (hi[i] as number)) continue;
      const gap = (counts[i] as number) * cars - (n[i] as number) * total;
      if (best < 0 || gap > bestGap) {
        best = i;
        bestGap = gap;
      }
    }
    n[best] = (n[best] as number) + 1;
    given++;
  }
  return keys.flatMap((color, i) => {
    const b = counts[i] as number;
    const k = n[i] as number;
    const q = Math.floor(b / k);
    const extra = b - q * k;
    return Array.from({ length: k }, (_, j) => ({ color, seats: j < extra ? q + 1 : q }));
  });
}
