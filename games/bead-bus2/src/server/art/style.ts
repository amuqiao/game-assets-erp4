// 画风读数（B2-0006 §9.1）：看「像不像竞品那种画」的三项纯结构读数，量法与画面层模拟无关：
//   有效色数 = exp(各色珠数的香农熵)（Hill 数 1 阶，生态学的「有效物种数」）：颜色多且用量均衡时大，几色独大时小；
//   左右镜像率 = 左半边的珠子里与左右镜像位置同色的比例（空格不算）：对称的模板角色接近 1，竞品构图不对称；
//   边界平均色差 = 四邻异色珠对的 CIEDE2000 平均值：相邻颜色对比强（饱和撞色）时大，同色系渐变时小。
// 纯函数、确定。
import { EMPTY_CELL, PALETTE } from "../../shared/palette.ts";
import { paletteDistance } from "./color.ts";
import type { Grid } from "./image.ts";

export interface Style {
  /** 色，两位小数。 */
  readonly effColors: number;
  /** 0–1，三位小数。 */
  readonly mirror: number;
  /** 一位小数；没有异色邻对时为 0。 */
  readonly edgeDe: number;
}

const keyIndex = new Map(PALETTE.map((c, i) => [c.key, i]));
const indexOf = (key: string): number => {
  const i = keyIndex.get(key);
  if (i === undefined) throw new RangeError(`unknown palette key ${key}`);
  return i;
};

export function styleOf(grid: Grid): Style {
  const { width, height, rows } = grid;
  const at = (x: number, y: number) => (rows[y] as string)[x] as string;
  const counts = new Map<string, number>();
  let beads = 0;
  let mirrored = 0;
  let halfBeads = 0;
  let edgePairs = 0;
  let edgeSum = 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const c = at(x, y);
      if (c === EMPTY_CELL) continue;
      beads++;
      counts.set(c, (counts.get(c) ?? 0) + 1);
      if (x < Math.floor(width / 2)) {
        halfBeads++;
        if (at(width - 1 - x, y) === c) mirrored++;
      }
      for (const [nx, ny] of [
        [x + 1, y],
        [x, y + 1],
      ] as const) {
        if (nx >= width || ny >= height) continue;
        const d = at(nx, ny);
        if (d === EMPTY_CELL || d === c) continue;
        edgePairs++;
        edgeSum += paletteDistance(indexOf(c), indexOf(d));
      }
    }
  if (beads === 0) throw new RangeError("style readings need at least one bead");
  const entropy = [...counts.values()].reduce((h, n) => h - (n / beads) * Math.log(n / beads), 0);
  return {
    effColors: Math.round(Math.exp(entropy) * 100) / 100,
    mirror: halfBeads === 0 ? 0 : Math.round((mirrored / halfBeads) * 1000) / 1000,
    edgeDe: edgePairs === 0 ? 0 : Math.round((edgeSum / edgePairs) * 10) / 10,
  };
}
