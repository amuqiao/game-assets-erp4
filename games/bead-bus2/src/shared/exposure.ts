// 颜色的遮挡度（出关改进，B2-0006 / B2-0007 实现修订）：只允许拿走这一色的珠子时，从底边够不到的该色珠子占比。
//   A3 每锁一颗都重找，同色连成片的区域被一辆车顺着自己的颜色一路剥开，这种颜色的车发出去总能坐满，不制造等待；
//   只有被别色挡住的珠子才会让车停着等。遮挡度 0 = 这一色自己就能剥完，1 = 一颗都够不到（被别色完全包住）。
// 出关用它派生车队变体（被遮挡的颜色拆成更多辆）与偏置开局车序（被遮挡的颜色排在前面），不进关卡、不改规则。
// 只做格网上的整数泛洪：从底行的空格或本色格出发，只走空格与本色格，到达的本色格即「自身可达」。
import type { Geometry } from "./rules/board.ts";

/** 遮挡度的刻度：整数 0–`OCCLUSION_SCALE`，避免浮点进入随机流与排序。 */
export const OCCLUSION_SCALE = 1024;

/** 每色（按 `geometry.colorKeys` 的编号）的遮挡度：够不到的本色珠子数 × `OCCLUSION_SCALE` ÷ 本色珠子数，向下取整。 */
export function occlusion(geometry: Geometry): number[] {
  const { cells, width, height, cellColor, neighbors, beadsByColor } = geometry;
  const seen = new Uint8Array(cells);
  const stack = new Int32Array(cells);
  return beadsByColor.map((own, color) => {
    seen.fill(0);
    let top = 0;
    const open = (cell: number) => {
      const c = cellColor[cell] as number;
      return c === -1 || c === color;
    };
    for (let cell = (height - 1) * width; cell < cells; cell++)
      if (open(cell)) {
        seen[cell] = 1;
        stack[top++] = cell;
      }
    let reached = 0;
    while (top > 0) {
      const cell = stack[--top] as number;
      if (cellColor[cell] === color) reached++;
      for (let d = 0; d < 4; d++) {
        const next = neighbors[cell * 4 + d] as number;
        if (next < 0 || seen[next] === 1 || !open(next)) continue;
        seen[next] = 1;
        stack[top++] = next;
      }
    }
    return Math.floor(((own.length - reached) * OCCLUSION_SCALE) / own.length);
  });
}

/** 被遮挡的颜色键（遮挡度 > 0），遮挡度从高到低、同值按键的字母序。 */
export function occludedColors(geometry: Geometry): string[] {
  const level = occlusion(geometry);
  return geometry.colorKeys
    .map((key, i) => ({ key, level: level[i] as number }))
    .filter((c) => c.level > 0)
    .sort((a, b) => b.level - a.level || (a.key < b.key ? -1 : 1))
    .map((c) => c.key);
}
