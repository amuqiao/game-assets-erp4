// 结构读数（B2-0006 §9）：评估器在画面读数之外加的几项，只记录、不进画面损失（等标定证明能预测可达难度再说）。
// 不放进 `pictureReadings`：那是画面模型的输入，加项会改模型口径。
//   regionCv    同色四连通区域面积（珠数）的变异系数（总体标准差 ÷ 均值）：区域大小的不均程度；
//   maxGateShare   与锁（`lock.ts`）同口径：对每个非前排色 c 把开局区之上的 c 当墙，从开局区扩散够不到的别色珠子
//               ÷ 全部珠子，取各色最大——一种颜色单独挡住多少珠子；
//   lockDepth   同一口径下，一颗珠子被几种颜色「各自单独」围住，取全部珠子的最大值：要出去得先打开几道不同颜色的墙。
//   colorEntropy    颜色分布熵：各色珠数的香农熵 ÷ ln(颜色数)（Pielou 均匀度，0–1）；1 即各色一样多，只有一色时为 0。
//   outlineCoverage 描边覆盖率：四邻异色的珠对（区域边界）里，含「出现在最多边界上的那一色」的比例；画了整圈描边的
//                   画接近 1，没有描边时约为 2 ÷ 颜色数。空格不算边界。
//   colorfulness    色彩度（Hasler & Süsstrunk 2003）：每颗珠子的 rg = R − G、yb = (R + G)/2 − B，
//                   √(σ_rg² + σ_yb²) + 0.3 √(μ_rg² + μ_yb²)；越高越艳、颜色对比越大。
// 纯函数、确定，只做格网上的整数泛洪。
import { PALETTE } from "../core/palette.ts";
import { Geometry } from "../core/rules/board.ts";
import type { Grid } from "./grid.ts";
import { frontColors, openRows, reach } from "./lock.ts";
import { regionSizes } from "./picture.ts";

export interface StructureReadings {
  /** 三位小数。 */
  readonly regionCv: number;
  /** 0–1，三位小数。 */
  readonly maxGateShare: number;
  /** 层数，0 表示没有珠子被锁住。 */
  readonly lockDepth: number;
  /** 0–1，三位小数。 */
  readonly colorEntropy: number;
  /** 0–1，三位小数；没有区域边界时为 0。 */
  readonly outlineCoverage: number;
  /** 一位小数。 */
  readonly colorfulness: number;
}

/** 色彩度（Hasler & Süsstrunk 2003），按珠子的调色板 RGB。 */
function colorfulness(geometry: Geometry): number {
  const { beadCell, cellColor, colorKeys } = geometry;
  const rgb = colorKeys.map((key) => {
    const color = PALETTE.find((c) => c.key === key);
    if (color === undefined) throw new RangeError(`unknown palette key ${key}`);
    return color.rgb;
  });
  let sumRg = 0;
  let sumYb = 0;
  let sqRg = 0;
  let sqYb = 0;
  for (const cell of beadCell) {
    const [r, g, b] = rgb[cellColor[cell] as number] as readonly [number, number, number];
    const rg = r - g;
    const yb = (r + g) / 2 - b;
    sumRg += rg;
    sumYb += yb;
    sqRg += rg * rg;
    sqYb += yb * yb;
  }
  const n = beadCell.length;
  const meanRg = sumRg / n;
  const meanYb = sumYb / n;
  const sdRg = Math.sqrt(Math.max(0, sqRg / n - meanRg ** 2));
  const sdYb = Math.sqrt(Math.max(0, sqYb / n - meanYb ** 2));
  return Math.hypot(sdRg, sdYb) + 0.3 * Math.hypot(meanRg, meanYb);
}

/** 颜色分布熵（Pielou 均匀度）。 */
function colorEntropy(counts: readonly number[], beads: number): number {
  const used = counts.filter((n) => n > 0);
  if (used.length < 2) return 0;
  const h = used.reduce((sum, n) => sum - (n / beads) * Math.log(n / beads), 0);
  return h / Math.log(used.length);
}

/** 描边覆盖率：区域边界的珠对里，含边界上最常见那一色的占比。 */
function outlineCoverage(geometry: Geometry): number {
  const { width, height, cellColor, colorKeys } = geometry;
  const touches = new Array<number>(colorKeys.length).fill(0);
  let pairs = 0;
  const visit = (a: number, b: number) => {
    if (a < 0 || b < 0 || a === b) return;
    pairs++;
    touches[a] = (touches[a] as number) + 1;
    touches[b] = (touches[b] as number) + 1;
  };
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (x < width - 1) visit(cellColor[i] as number, cellColor[i + 1] as number);
      if (y < height - 1) visit(cellColor[i] as number, cellColor[i + width] as number);
    }
  return pairs === 0 ? 0 : Math.max(...touches) / pairs;
}

const round3 = (value: number) => Math.round(value * 1000) / 1000;

export function structureReadings(grid: Grid): StructureReadings {
  const geometry = new Geometry(grid.width, grid.height, grid.rows);
  const { cells, cellColor, beadCell, colorKeys, width, height } = geometry;
  const beads = beadCell.length;
  if (beads === 0) throw new RangeError("structure readings need at least one bead");

  const sizes = regionSizes(geometry);
  const mean = beads / sizes.length;
  const variance = sizes.reduce((sum, n) => sum + (n - mean) ** 2, 0) / sizes.length;

  const from = (height - openRows(height)) * width;
  const front = frontColors(geometry);
  const lockedBy = new Uint8Array(cells);
  const wall = new Uint8Array(cells);
  let widest = 0;
  for (let c = 0; c < colorKeys.length; c++) {
    if (front.has(c)) continue;
    for (let i = 0; i < cells; i++) wall[i] = i < from && cellColor[i] === c ? 1 : 0;
    const seen = reach(geometry, wall, from);
    let cut = 0;
    for (const cell of beadCell) {
      if (cell >= from || wall[cell] === 1 || seen[cell] === 1) continue;
      cut++;
      lockedBy[cell] = (lockedBy[cell] as number) + 1;
    }
    widest = Math.max(widest, cut);
  }
  let lockDepth = 0;
  for (const cell of beadCell) lockDepth = Math.max(lockDepth, lockedBy[cell] as number);

  const counts = new Array<number>(colorKeys.length).fill(0);
  for (const cell of beadCell) counts[cellColor[cell] as number] = (counts[cellColor[cell] as number] as number) + 1;
  return {
    regionCv: round3(Math.sqrt(variance) / mean),
    maxGateShare: round3(widest / beads),
    lockDepth,
    colorEntropy: round3(colorEntropy(counts, beads)),
    outlineCoverage: round3(outlineCoverage(geometry)),
    colorfulness: Math.round(colorfulness(geometry) * 10) / 10,
  };
}
