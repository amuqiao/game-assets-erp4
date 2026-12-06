// 结构读数（B2-0016 §3）：评估器在画面读数之外加的三项，只记录、不进画面损失（等标定证明能预测可达难度再说）。
// 不放进 `pictureReadings`：那是画面模型的输入，加项会改模型口径。
//   regionCv    同色四连通块大小（珠数）的变异系数（总体标准差 ÷ 均值）：块大小悬殊程度；
//   wallShare   与锁（`lock.ts`）同口径：对每个非前排色 c 把开局区之上的 c 当墙，从开局区扩散够不到的别色珠子
//               ÷ 全部珠子，取各色最大——一种颜色单独挡住多少珠子；
//   nesting     同一口径下，一颗珠子被几种颜色「各自单独」围住，取全部珠子的最大值：要出去得先打开几道不同颜色的墙。
// 纯函数、确定，只做格网上的整数泛洪。
import { Geometry } from "../rules/board.ts";
import type { Grid } from "./grid.ts";
import { frontColors, openRows, reach } from "./lock.ts";
import { regionSizes } from "./picture.ts";

export interface StructureReadings {
  /** 三位小数。 */
  readonly regionCv: number;
  /** 0–1，三位小数。 */
  readonly wallShare: number;
  /** 层数，0 表示没有珠子被锁住。 */
  readonly nesting: number;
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
  let nesting = 0;
  for (const cell of beadCell) nesting = Math.max(nesting, lockedBy[cell] as number);

  return { regionCv: round3(Math.sqrt(variance) / mean), wallShare: round3(widest / beads), nesting };
}
