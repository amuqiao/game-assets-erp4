// 参考分布距离（B2-0006 §9.1）：把一张画的局部纹理与区域面积分布，和一组参考画作（竞品 38×52 原图）的合并分布比，
// 用一个数回答「像不像参考」。参考分布是数据，由服务端传入；这里只放定义，纯函数、确定。
//   局部模式 KL 散度  每个 2×2 窗按同色关系编号（颜色无关：首次出现的颜色记 0、再一种记 1……，空格记 `_`），全集
//                     52 种；含空格的窗不计（只比画面本身）。两边都按本图的窗数加 0.5 平滑，取双向 KL 的平均
//                     ½·KL(参考 ‖ 本图) + ½·KL(本图 ‖ 参考)：单向只罚「参考常见、本图缺」，本图多出参考没有的
//                     模式（如撒随机点）也要罚。出处：Lucas & Volz 2019，Tile Pattern KL-Divergence（GECCO），
//                     其中的权重 w 取 0.5。
//   区域面积分布距离  同色四连通区域按 log₂(珠数 + 1) 分 12 桶，每桶按珠数加权（即「一颗珠子落在多大的区域里」的分布），
//                     与参考直方图的一维 Wasserstein 距离（累计差的绝对值之和，单位：面积的倍增级）。出处：Rubner、
//                     Tomasi、Guibas 2000，Earth Mover's Distance。
import { Geometry } from "../core/rules/board.ts";
import type { Grid } from "./grid.ts";
import { regionSizes } from "./picture.ts";

/** 面积直方图的桶数：第 b 桶是 log₂(珠数 + 1) 取整为 b 的区域，末桶收 2¹¹ − 1 珠以上。 */
export const AREA_BINS = 12;
/** 平滑项（Lucas & Volz 的 ε）。 */
const PATTERN_EPSILON = 0.5;

/** 参考分布：模式概率（键见 `PATTERN_KEYS`，缺键即 0）与面积直方图（和为 1）。 */
export interface ReferenceDistribution {
  readonly patterns: Readonly<Record<string, number>>;
  readonly areas: readonly number[];
}

/** 2×2 模式的全集：每格空格或颜色编号，编号按出现顺序从 0 起（限制增长串）。 */
export const PATTERN_KEYS: readonly string[] = (() => {
  const out: string[] = [];
  const walk = (prefix: string, next: number) => {
    if (prefix.length === 4) {
      out.push(prefix);
      return;
    }
    walk(`${prefix}_`, next);
    for (let c = 0; c <= next && c < 4; c++) walk(prefix + String(c), c === next ? next + 1 : next);
  };
  walk("", 0);
  return out;
})();

/** 一个 2×2 窗的模式键（左上、右上、左下、右下）。 */
function patternKey(cells: readonly number[]): string {
  const ids = new Map<number, number>();
  let key = "";
  for (const c of cells) {
    if (c < 0) {
      key += "_";
      continue;
    }
    if (!ids.has(c)) ids.set(c, ids.size);
    key += String(ids.get(c));
  }
  return key;
}

/** 各模式的窗数；宽或高不足 2 时为空。 */
export function patternCounts(grid: Grid): Map<string, number> {
  const { width, height, cellColor } = new Geometry(grid.width, grid.height, grid.rows);
  const counts = new Map<string, number>();
  for (let y = 0; y + 1 < height; y++)
    for (let x = 0; x + 1 < width; x++) {
      const i = y * width + x;
      const key = patternKey([
        cellColor[i] as number,
        cellColor[i + 1] as number,
        cellColor[i + width] as number,
        cellColor[i + width + 1] as number,
      ]);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  return counts;
}

/** 按珠数加权的区域面积直方图（和为 1）。 */
export function areaHistogram(grid: Grid): number[] {
  const sizes = regionSizes(new Geometry(grid.width, grid.height, grid.rows));
  const beads = sizes.reduce((a, b) => a + b, 0);
  if (beads === 0) throw new RangeError("area histogram needs at least one bead");
  const hist = new Array<number>(AREA_BINS).fill(0);
  for (const n of sizes) {
    const b = Math.min(AREA_BINS - 1, Math.floor(Math.log2(n + 1)));
    hist[b] = (hist[b] as number) + n / beads;
  }
  return hist;
}

/** 不含空格的模式（颜色无关分割，15 种）。 */
const FILLED_KEYS = PATTERN_KEYS.filter((k) => !k.includes("_"));

/** ½·KL(参考 ‖ 本图) + ½·KL(本图 ‖ 参考)，只计不含空格的窗；本图没有这样的窗时为 0。 */
export function patternKl(reference: ReferenceDistribution, grid: Grid): number {
  const counts = patternCounts(grid);
  const windows = FILLED_KEYS.reduce((a, k) => a + (counts.get(k) ?? 0), 0);
  if (windows === 0) return 0;
  const refTotal = FILLED_KEYS.reduce((a, k) => a + (reference.patterns[k] ?? 0), 0);
  if (!(refTotal > 0)) throw new RangeError("reference has no filled 2x2 pattern");
  const denominator = windows + PATTERN_EPSILON * FILLED_KEYS.length;
  let forward = 0;
  let backward = 0;
  for (const key of FILLED_KEYS) {
    const p = ((counts.get(key) ?? 0) + PATTERN_EPSILON) / denominator;
    const q = (((reference.patterns[key] ?? 0) / refTotal) * windows + PATTERN_EPSILON) / denominator;
    forward += q * Math.log(q / p);
    backward += p * Math.log(p / q);
  }
  return (forward + backward) / 2;
}

/** 一维 Wasserstein 距离：两条直方图累计差的绝对值之和（桶宽 1）。 */
export function areaW1(reference: ReferenceDistribution, grid: Grid): number {
  const hist = areaHistogram(grid);
  let cumulative = 0;
  let sum = 0;
  for (let b = 0; b < AREA_BINS; b++) {
    cumulative += (hist[b] as number) - ((reference.areas[b] as number | undefined) ?? 0);
    sum += Math.abs(cumulative);
  }
  return sum;
}

/** 多张画合并成参考分布：每张先各自归一，再取平均（每张画同权）。 */
export function poolReference(grids: readonly Grid[]): ReferenceDistribution {
  if (grids.length === 0) throw new RangeError("reference needs at least one grid");
  const patterns: Record<string, number> = {};
  const areas = new Array<number>(AREA_BINS).fill(0);
  for (const grid of grids) {
    const counts = patternCounts(grid);
    const windows = [...counts.values()].reduce((a, b) => a + b, 0);
    for (const [key, n] of counts) patterns[key] = (patterns[key] ?? 0) + n / windows / grids.length;
    areaHistogram(grid).forEach((v, b) => {
      areas[b] = (areas[b] as number) + v / grids.length;
    });
  }
  return { patterns, areas };
}
