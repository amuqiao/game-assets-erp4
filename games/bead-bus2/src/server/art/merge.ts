// 颜色合并（B2-0005 §4.1，R7、R28、R31）：「色差 × 边界惩罚」。画作阶段合并到该尺寸的颜色上限，出关阶段用同一个
// `mergeToN` 合并到种子取到的 N（现算、不存）。纯函数、确定：
//   代价(a, b) = ΔE(a, b) × (1 + λ · r(a, b))，λ = 3；r = 共享边 L(a, b) ÷ min(周长 P(a), P(b))
//   每轮取代价最小的一对（同代价取两色珠子总数小的，再取调色板序号小的：先比较小序号、再比较大序号），珠子少的
//   并入珠子多的（同珠子数时序号大的并入序号小的），重算共享边与周长，直到颜色数 ≤ n 且同图两两色差都不小于
//   `PICTURE_MIN_DELTA_E`（调色板里有近似色，B2-0005 §3）；颜色数已够但还有近似色对时，只在近似色对里挑。
// 不因珠子少而合并（点缀色原样保留）。每一步记保真分：与输入网格逐格一致的珠子格占全部珠子格的比例。

import { EMPTY_CELL, PALETTE } from "../../shared/core/palette.ts";
import { PICTURE_MIN_DELTA_E } from "../../shared/limits.ts";
import { paletteDistance } from "./color.ts";
import type { Grid } from "./image.ts";

/** 边界惩罚系数 λ（暂定）。 */
export const BOUNDARY_PENALTY = 3;

/** 一对颜色的判据读数。 */
export interface PairReading {
  /** 两色键，按调色板序。 */
  readonly pair: readonly [string, string];
  /** 两色的 CIEDE2000 色差。 */
  readonly deltaE: number;
  /** 接触率 L ÷ min(P(a), P(b))，0 = 不接触，1 = 小的那色被另一色整个包住。 */
  readonly r: number;
  /** 代价 ΔE × (1 + λ · r)。 */
  readonly cost: number;
}

export interface MergeStep extends PairReading {
  /** 被并掉的颜色键（珠子少的一色）。 */
  readonly from: string;
  /** 并入的颜色键（珠子多的一色，仍是调色板里已有的那一色）。 */
  readonly into: string;
  /** 本轮为何合并：`count` = 颜色数超过上限；`distinct` = 颜色数已够，但这一对色差 < `PICTURE_MIN_DELTA_E`。 */
  readonly reason: "count" | "distinct";
  /** 本轮改色的格数（被并掉的颜色在本轮之前的珠子数）。 */
  readonly changedCells: number;
  /** 本轮之后的颜色数。 */
  readonly colors: number;
  /** 本轮之后与输入网格逐格一致的珠子格比例（0–1）。 */
  readonly fidelity: number;
}

export interface MergeResult {
  readonly grid: Grid;
  /** 每轮一步，按合并顺序；颜色数已 ≤ n 时为空。 */
  readonly steps: readonly MergeStep[];
  /** 调色板序号 → 合并后的序号（未出现的颜色映射到自己）。 */
  readonly recolor: readonly number[];
}

const PALETTE_COUNT = PALETTE.length;
const keyIndex = new Map(PALETTE.map((c, i) => [c.key, i]));
const keyOf = (i: number) => (PALETTE[i] as (typeof PALETTE)[number]).key;

/** 网格转为调色板序号数组（-1 为空格）；形状不符或未知颜色键是调用方的错误。 */
function indexCells(grid: Grid): Int8Array {
  if (grid.rows.length !== grid.height) throw new Error(`grid has ${grid.rows.length} rows, expected ${grid.height}`);
  const cells = new Int8Array(grid.width * grid.height);
  grid.rows.forEach((row, y) => {
    if (row.length !== grid.width) throw new Error(`grid row ${y} has ${row.length} cells, expected ${grid.width}`);
    for (let x = 0; x < grid.width; x++) {
      const ch = row[x] as string;
      const i = ch === EMPTY_CELL ? -1 : keyIndex.get(ch);
      if (i === undefined) throw new Error(`grid cell (${x},${y}) has unknown color key ${ch}`);
      cells[y * grid.width + x] = i;
    }
  });
  return cells;
}

/** 每色珠子数（按调色板序号）。 */
export function colorCounts(grid: Grid): number[] {
  const counts = new Array<number>(PALETTE_COUNT).fill(0);
  for (const i of indexCells(grid)) if (i >= 0) counts[i] = (counts[i] as number) + 1;
  return counts;
}

interface Adjacency {
  readonly counts: number[];
  /** 周长：与「非本色的格、空格或画框」相邻的边数。 */
  readonly perimeter: number[];
  /** 共享边（四邻接的格对，一边一色），下标 a * 调色板色数 + b（a < b）。 */
  readonly shared: Int32Array;
}

function adjacency(cells: Int8Array, width: number, height: number): Adjacency {
  const counts = new Array<number>(PALETTE_COUNT).fill(0);
  const perimeter = new Array<number>(PALETTE_COUNT).fill(0);
  const shared = new Int32Array(PALETTE_COUNT * PALETTE_COUNT);
  const at = (x: number, y: number) =>
    x < 0 || y < 0 || x >= width || y >= height ? -1 : (cells[y * width + x] as number);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const a = at(x, y);
      if (a < 0) continue;
      counts[a] = (counts[a] as number) + 1;
      for (const b of [at(x - 1, y), at(x + 1, y), at(x, y - 1), at(x, y + 1)])
        if (b !== a) perimeter[a] = (perimeter[a] as number) + 1;
      // Each shared edge once: from its left or upper cell.
      for (const b of [at(x + 1, y), at(x, y + 1)])
        if (b >= 0 && b !== a) {
          const k = a < b ? a * PALETTE_COUNT + b : b * PALETTE_COUNT + a;
          shared[k] = (shared[k] as number) + 1;
        }
    }
  return { counts, perimeter, shared };
}

function reading(adj: Adjacency, a: number, b: number): PairReading {
  const deltaE = paletteDistance(a, b);
  const r =
    (adj.shared[a * PALETTE_COUNT + b] as number) / Math.min(adj.perimeter[a] as number, adj.perimeter[b] as number);
  return { pair: [keyOf(a), keyOf(b)], deltaE, r, cost: deltaE * (1 + BOUNDARY_PENALTY * r) };
}

const presentOf = (adj: Adjacency) => adj.counts.flatMap((c, i) => (c > 0 ? [i] : []));

/** 出现的颜色里有没有色差 < `PICTURE_MIN_DELTA_E` 的一对。 */
function hasNearPair(present: readonly number[]): boolean {
  for (let p = 0; p < present.length; p++)
    for (let q = p + 1; q < present.length; q++)
      if (paletteDistance(present[p] as number, present[q] as number) < PICTURE_MIN_DELTA_E) return true;
  return false;
}

/** 网格里色差最小的一对颜色及其色差（不足两色为 null；准入与报告用）。 */
export function closestPair(grid: Grid): { readonly pair: readonly [string, string]; readonly deltaE: number } | null {
  const present = colorCounts(grid).flatMap((c, i) => (c > 0 ? [i] : []));
  let best: { pair: [string, string]; deltaE: number } | null = null;
  for (let p = 0; p < present.length; p++)
    for (let q = p + 1; q < present.length; q++) {
      const [a, b] = [present[p] as number, present[q] as number];
      const d = paletteDistance(a, b);
      if (best === null || d < best.deltaE) best = { pair: [keyOf(a), keyOf(b)], deltaE: d };
    }
  return best;
}

/** 网格里每对出现的颜色的判据读数，按调色板序（单元测试核对判据用，与 `mergeToN` 同一计算）。 */
export function pairReadings(grid: Grid): PairReading[] {
  const adj = adjacency(indexCells(grid), grid.width, grid.height);
  const present = presentOf(adj);
  const out: PairReading[] = [];
  for (let p = 0; p < present.length; p++)
    for (let q = p + 1; q < present.length; q++) out.push(reading(adj, present[p] as number, present[q] as number));
  return out;
}

/**
 * 按「色差 × 边界惩罚」把网格合并到至多 `n` 色（`n` ≥ 1 的整数），并消掉同图色差 < `PICTURE_MIN_DELTA_E` 的近似色
 * 对。都已满足时原样返回、没有步骤。画作阶段 `n` 取该尺寸的颜色上限；出关阶段取种子抽到的 N（R28、R30）。
 */
export function mergeToN(grid: Grid, n: number): MergeResult {
  if (!Number.isInteger(n) || n < 1) throw new Error(`mergeToN: n must be a positive integer, got ${n}`);
  const original = indexCells(grid);
  const cells = Int8Array.from(original);
  const recolor = PALETTE.map((_, i) => i);
  const steps: MergeStep[] = [];
  let beads = 0;
  for (const i of original) if (i >= 0) beads += 1;

  for (;;) {
    const adj = adjacency(cells, grid.width, grid.height);
    const present = presentOf(adj);
    const tooMany = present.length > n;
    if (!tooMany && !hasNearPair(present)) break;
    let best: { a: number; b: number; reading: PairReading; total: number } | null = null;
    // Pairs in palette order (smaller index, then larger): only a strictly better pair replaces the best, so equal
    // cost and equal bead total keep the earlier pair. With few enough colors only near pairs are candidates.
    for (let p = 0; p < present.length; p++)
      for (let q = p + 1; q < present.length; q++) {
        const [a, b] = [present[p] as number, present[q] as number];
        if (!tooMany && paletteDistance(a, b) >= PICTURE_MIN_DELTA_E) continue;
        const r = reading(adj, a, b);
        const total = (adj.counts[a] as number) + (adj.counts[b] as number);
        if (best === null || r.cost < best.reading.cost || (r.cost === best.reading.cost && total < best.total))
          best = { a, b, reading: r, total };
      }
    const { a, b, reading: chosen } = best as NonNullable<typeof best>;
    const [from, into] = (adj.counts[a] as number) < (adj.counts[b] as number) ? [a, b] : [b, a];
    for (let k = 0; k < cells.length; k++) if (cells[k] === from) cells[k] = into;
    for (let i = 0; i < recolor.length; i++) if (recolor[i] === from) recolor[i] = into;
    let same = 0;
    for (let k = 0; k < cells.length; k++) if ((original[k] as number) >= 0 && cells[k] === original[k]) same += 1;
    steps.push({
      ...chosen,
      reason: tooMany ? "count" : "distinct",
      from: keyOf(from),
      into: keyOf(into),
      changedCells: adj.counts[from] as number,
      colors: present.length - 1,
      fidelity: same / beads,
    });
  }

  const rows: string[] = [];
  for (let y = 0; y < grid.height; y++) {
    let row = "";
    for (let x = 0; x < grid.width; x++) {
      const i = cells[y * grid.width + x] as number;
      row += i < 0 ? EMPTY_CELL : keyOf(i);
    }
    rows.push(row);
  }
  return { grid: { width: grid.width, height: grid.height, rows }, steps, recolor };
}
