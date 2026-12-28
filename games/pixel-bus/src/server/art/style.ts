// 画风读数（B2-0006 §9.1）：看「像不像竞品那种画」的四项纯结构读数，量法与画面层模拟无关：
//   有效色数 = exp(各色珠数的香农熵)（Hill 数 1 阶，生态学的「有效物种数」）：颜色多且用量均衡时大，几色独大时小；
//   左右镜像率 = 左半边的珠子里与左右镜像位置同色的比例（空格不算）：对称的模板角色接近 1，竞品构图不对称；
//   边界平均色差 = 四邻异色珠对的 CIEDE2000 平均值：相邻颜色对比强（饱和撞色）时大，同色系渐变时小。
//   硬边占比 = 四邻里有珠子与自己明度 L* 差 ≥ `HARD_EDGE_LIGHTNESS` 的珠子占比：明暗硬边（hard edge）铺得多，画面就
//     处处抢眼、主体跳不出来；竞品用色相多、明度近的色块铺背景，强明暗只留给主体（RS 结论见 B2-0006 §9.1）。
// 纯函数、确定。

import { paletteDistance, rgbToLab } from "../../shared/artwork/color.ts";
import type { Grid } from "../../shared/artwork/image.ts";
import { EMPTY_CELL, PALETTE } from "../../shared/core/palette.ts";

export interface Style {
  /** 色，两位小数。 */
  readonly effColors: number;
  /** 0–1，三位小数。 */
  readonly mirror: number;
  /** 一位小数；没有异色邻对时为 0。 */
  readonly edgeDe: number;
  /** 0–1，三位小数。 */
  readonly hardEdges: number;
}

/** 算硬边的明度差（CIELAB L*，0–100）。 */
const HARD_EDGE_LIGHTNESS = 25;

const keyIndex = new Map(PALETTE.map((c, i) => [c.key, i]));
const lightnessOf = new Map(PALETTE.map((c) => [c.key, rgbToLab(c.rgb[0], c.rgb[1], c.rgb[2])[0]]));
const lightness = (key: string): number => {
  const l = lightnessOf.get(key);
  if (l === undefined) throw new RangeError(`unknown palette key ${key}`);
  return l;
};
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
  let hard = 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const c = at(x, y);
      if (c === EMPTY_CELL) continue;
      beads++;
      counts.set(c, (counts.get(c) ?? 0) + 1);
      const l = lightness(c);
      const hardNeighbour = (
        [
          [x + 1, y],
          [x - 1, y],
          [x, y + 1],
          [x, y - 1],
        ] as const
      ).some(([nx, ny]) => {
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) return false;
        const d = at(nx, ny);
        return d !== EMPTY_CELL && Math.abs(lightness(d) - l) >= HARD_EDGE_LIGHTNESS;
      });
      if (hardNeighbour) hard++;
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
    hardEdges: Math.round((hard / beads) * 1000) / 1000,
  };
}
