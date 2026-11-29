// 管线第 4 步（B2-0005 §3）：颜色合并，「色差最近」。① 珠子数少于行的最少座位的颜色，少的先并，并入色差最近的
// 保留色；② 颜色数仍超过行的颜色上限时，反复合并色差最近的一对，少并多。平局一律取调色板序号小的（与 ERP3
// `normalize.ts` 同口径；同珠子数的一对里序号大的并入序号小的）。
import { EMPTY_CELL, PALETTE } from "../../shared/palette.ts";
import { paletteDistance } from "./color.ts";
import type { Grid } from "./image.ts";

export type MergeReason = "FEW_BEADS" | "TOO_MANY_COLORS";

export interface Merge {
  /** 被并掉的颜色键。 */
  readonly from: string;
  /** 并入的颜色键。 */
  readonly into: string;
  /** 被并掉的颜色在并入前的珠子数。 */
  readonly beads: number;
  /** 两色的 CIEDE2000 色差（保留两位小数）。 */
  readonly delta: number;
  readonly reason: MergeReason;
}

export interface MergeResult {
  readonly grid: Grid;
  readonly merges: readonly Merge[];
  /** 合并前的调色板序号 → 合并后的序号。 */
  readonly recolor: readonly number[];
}

const keyIndex = new Map(PALETTE.map((c, i) => [c.key, i]));
const round2 = (v: number) => Math.round(v * 100) / 100;

/** 每色珠子数（按调色板序号）。 */
export function colorCounts(grid: Grid): number[] {
  const counts = new Array<number>(PALETTE.length).fill(0);
  for (const row of grid.rows)
    for (const cell of row)
      if (cell !== EMPTY_CELL) {
        const i = keyIndex.get(cell) as number;
        counts[i] = (counts[i] as number) + 1;
      }
  return counts;
}

/** `seatsMin`：行所在档的座位下限；`colorsMax`：行的颜色上限。 */
export function mergeColors(grid: Grid, seatsMin: number, colorsMax: number): MergeResult {
  const counts = colorCounts(grid);
  const recolor = PALETTE.map((_, i) => i);
  const merges: Merge[] = [];
  const used = () => counts.flatMap((n, i) => (n > 0 ? [i] : []));
  const merge = (from: number, into: number, reason: MergeReason) => {
    merges.push({
      from: (PALETTE[from] as (typeof PALETTE)[number]).key,
      into: (PALETTE[into] as (typeof PALETTE)[number]).key,
      beads: counts[from] as number,
      delta: round2(paletteDistance(from, into)),
      reason,
    });
    counts[into] = (counts[into] as number) + (counts[from] as number);
    counts[from] = 0;
    for (let i = 0; i < recolor.length; i++) if (recolor[i] === from) recolor[i] = into;
  };

  // ① 少于最少座位的颜色：珠子最少的先并（同数取序号小），并入色差最近的另一种已用色（同距取序号小）。
  for (;;) {
    const colors = used();
    if (colors.length <= 1) break;
    let small: number | null = null;
    for (const i of colors)
      if ((counts[i] as number) < seatsMin && (small === null || (counts[i] as number) < (counts[small] as number)))
        small = i;
    if (small === null) break;
    let into: number | null = null;
    for (const j of colors)
      if (j !== small && (into === null || paletteDistance(small, j) < paletteDistance(small, into))) into = j;
    merge(small, into as number, "FEW_BEADS");
  }

  // ② 超过颜色上限：色差最近的一对（先遇到的优先），少并多；同数时序号大的并入序号小的。
  for (;;) {
    const colors = used();
    if (colors.length <= colorsMax) break;
    let pair: [number, number] | null = null;
    let best = Number.POSITIVE_INFINITY;
    for (let a = 0; a < colors.length; a++)
      for (let b = a + 1; b < colors.length; b++) {
        const d = paletteDistance(colors[a] as number, colors[b] as number);
        if (d < best) {
          best = d;
          pair = [colors[a] as number, colors[b] as number];
        }
      }
    const [i, j] = pair as [number, number];
    if ((counts[i] as number) < (counts[j] as number)) merge(i, j, "TOO_MANY_COLORS");
    else merge(j, i, "TOO_MANY_COLORS");
  }

  const rows = grid.rows.map((row) =>
    [...row]
      .map((cell) =>
        cell === EMPTY_CELL
          ? EMPTY_CELL
          : (PALETTE[recolor[keyIndex.get(cell) as number] as number] as (typeof PALETTE)[number]).key,
      )
      .join(""),
  );
  return { grid: { width: grid.width, height: grid.height, rows }, merges, recolor };
}
