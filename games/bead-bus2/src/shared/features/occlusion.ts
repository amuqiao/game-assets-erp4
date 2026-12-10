// 每色遮挡度（B2-0006 §2，v1 `exposure.ts` 并入）：只允许拿走这一色的珠子时，从底边够不到的该色珠子占比。
// A3 每锁一颗都重找，同色连片会被一辆车顺色剥开，这种颜色的车发出去总能坐满、不制造等待；只有被别色挡住的珠子才会
// 让车停着等。0 = 这一色自己就能剥完，`OCCLUSION_SCALE` = 一颗都够不到。只做格网上的整数泛洪。
import type { Geometry } from "../core/rules/board.ts";

/** 遮挡度的刻度：整数 0–`OCCLUSION_SCALE`，避免浮点进入随机流与排序。 */
export const OCCLUSION_SCALE = 1024;

/**
 * 颜色 `color` 自剥泛洪：从底行的空格或本色格出发，只走空格与本色格。返回每格是否到达（1 = 到达）。
 */
export function selfPeel(geometry: Geometry, color: number): Uint8Array {
  const { cells, width, height, cellColor, neighbors } = geometry;
  const seen = new Uint8Array(cells);
  const stack = new Int32Array(cells);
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
  while (top > 0) {
    const cell = stack[--top] as number;
    for (let d = 0; d < 4; d++) {
      const next = neighbors[cell * 4 + d] as number;
      if (next < 0 || seen[next] === 1 || !open(next)) continue;
      seen[next] = 1;
      stack[top++] = next;
    }
  }
  return seen;
}

/** 每色（按 `geometry.colorKeys` 的编号）的遮挡度：够不到的本色珠子数 × `OCCLUSION_SCALE` ÷ 本色珠子数，向下取整。 */
export function occlusion(geometry: Geometry): number[] {
  return geometry.beadsByColor.map((own, color) => {
    const seen = selfPeel(geometry, color);
    let reached = 0;
    for (let j = 0; j < own.length; j++) if (seen[own[j] as number] === 1) reached++;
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
