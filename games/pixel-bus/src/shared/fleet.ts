// 车队（B2-0007 §1，R1、R26、R27）：只设单车上限 Smax，不设目标座位。每色 n = ⌈b ÷ Smax⌉ 辆；q = ⌊b ÷ n⌋、
// r = b − q·n：r 辆 q + 1 座、其余 q 座（色内座位差 ≤ 1）。珠子数 ≤ Smax 的颜色（含点缀色）就是 1 辆车、座位 = 珠子数。
// 车数由画作与 Smax 唯一决定：不搜索，没有可行车数区间，也没有遮挡变体车队。
import { SEAT_MAX } from "./core/limits.ts";
import type { CarSpec } from "./core/rules/board.ts";

/** 每色珠子数（颜色键 → 颜色数）。 */
export type BeadCounts = Readonly<Record<string, number>>;

/** 行字符串里每色的珠子数（`.` 为空格）。 */
export function beadCounts(rows: readonly string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const row of rows) for (const ch of row) if (ch !== ".") counts[ch] = (counts[ch] ?? 0) + 1;
  return counts;
}

/** 一色按 Smax 拆出的座位（座位多的在前）。 */
export function splitColor(beads: number, seatCap: number): number[] {
  if (!Number.isSafeInteger(beads) || beads < 1) throw new RangeError(`bead count ${beads} is not ≥ 1`);
  checkSeatCap(seatCap);
  const n = Math.ceil(beads / seatCap);
  const q = Math.floor(beads / n);
  const r = beads - q * n;
  return Array.from({ length: n }, (_, j) => (j < r ? q + 1 : q));
}

/** 车队：颜色键升序，同色内座位多的在前（排进列由排布策略决定，这里只给内容）。 */
export function deriveFleet(beads: BeadCounts, seatCap: number): CarSpec[] {
  checkSeatCap(seatCap);
  const keys = Object.keys(beads).sort();
  if (keys.length === 0) throw new RangeError("no beads");
  return keys.flatMap((color) => splitColor(beads[color] as number, seatCap).map((seats) => ({ color, seats })));
}

/** 车数 Σ⌈b ÷ Smax⌉（R27：⌈B ÷ Smax⌉ ≤ 车数 < B ÷ Smax + N）。 */
export const fleetSize = (beads: BeadCounts, seatCap: number): number =>
  Object.values(beads).reduce((sum, b) => sum + splitColor(b, seatCap).length, 0);

function checkSeatCap(seatCap: number): void {
  if (!Number.isSafeInteger(seatCap) || seatCap < 1 || seatCap > SEAT_MAX)
    throw new RangeError(`seat cap ${seatCap} is not within 1–${SEAT_MAX}`);
}
