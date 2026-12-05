// 画作的层叠度（B2-0005 §3.10）：大块平涂还是层叠点缀。两个纯结构读数，只进属性、报告与挑选，不拦截：
//   边界密度 = 四邻接的珠对里两珠颜色不同的比例（空格不算）；
//   平均块   = 珠子数 ÷ 同色四连通块数。
// 开发库 26 张场景画边界密度 0.24–0.50、平均块 4–18 珠；B2-0006 的遮挡特征在它们上面全部饱和，分不出这两类。
import { EMPTY_CELL } from "../../shared/palette.ts";
import type { Grid } from "./image.ts";

export interface Texture {
  /** 0–1，三位小数。 */
  readonly edgeDensity: number;
  /** 珠，一位小数。 */
  readonly meanRegion: number;
}

export function textureOf(grid: Grid): Texture {
  const { width, height, rows } = grid;
  const at = (x: number, y: number) => (rows[y] as string)[x] as string;
  let pairs = 0;
  let different = 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const c = at(x, y);
      if (c === EMPTY_CELL) continue;
      for (const [nx, ny] of [
        [x + 1, y],
        [x, y + 1],
      ] as const) {
        if (nx >= width || ny >= height || at(nx, ny) === EMPTY_CELL) continue;
        pairs++;
        if (at(nx, ny) !== c) different++;
      }
    }
  const seen = new Uint8Array(width * height);
  let beads = 0;
  let regions = 0;
  for (let start = 0; start < width * height; start++) {
    const c = at(start % width, Math.floor(start / width));
    if (seen[start] === 1 || c === EMPTY_CELL) continue;
    regions++;
    seen[start] = 1;
    const stack = [start];
    while (stack.length > 0) {
      const i = stack.pop() as number;
      beads++;
      const x = i % width;
      const y = Math.floor(i / width);
      for (const [nx, ny] of [
        [x + 1, y],
        [x - 1, y],
        [x, y + 1],
        [x, y - 1],
      ] as const) {
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const j = ny * width + nx;
        if (seen[j] === 0 && at(nx, ny) === c) {
          seen[j] = 1;
          stack.push(j);
        }
      }
    }
  }
  return {
    edgeDensity: pairs === 0 ? 0 : Math.round((different / pairs) * 1000) / 1000,
    meanRegion: regions === 0 ? 0 : Math.round((beads / regions) * 10) / 10,
  };
}
