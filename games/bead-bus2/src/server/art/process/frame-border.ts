import { isBackground, keyDistance, labelRegions, lightness, neighbours, paint, usedColors } from "./regions.ts";
import type { ProcessContext, ProcessInput, ProcessStrategy } from "./strategy.ts";

export const FRAME = {
  /** 背景块至少几车（× Smax）的珠数。 */
  big: 2,
  /** 每圈宽度区间（格）。 */
  ring: [1, 2] as const,
  /** 边框色与背景色、与彼此的最小色差。 */
  apart: 15,
} as const;

export const frameBorder: ProcessStrategy = {
  key: "frame_border",
  version: 1,
  title: "边框",
  variable: true,
  focusable: false,
  apply({ grid, size }: ProcessInput, { rng }: ProcessContext) {
    const { width, height } = grid;
    const regions = labelRegions(grid);
    const backs = regions.blocks
      .map((b, id) => ({ b, id }))
      .filter(({ b }) => b.size > FRAME.big * size.smax && isBackground(b, grid));
    if (backs.length === 0) return { grid, changed: 0, note: "没有贴边的大片背景" };
    const backColors = new Set(backs.map(({ b }) => b.color));
    const used = usedColors(grid);
    const darkest = used.reduce((a, c) => (lightness(c) < lightness(a) ? c : a));
    const touching = new Set(
      backs.flatMap(({ id }) => neighbours(regions, grid, id).map((n) => regions.blocks[n]?.color as string)),
    );
    const pool = used.filter(
      (c) => c !== darkest && !touching.has(c) && [...backColors].every((bc) => keyDistance(bc, c) >= FRAME.apart),
    );
    const colors: string[] = [];
    while (colors.length < 2) {
      const left = pool.filter((c) => colors.every((o) => keyDistance(o, c) >= FRAME.apart));
      if (left.length === 0) break;
      colors.push(left[rng.below(left.length)] as string);
    }
    if (colors.length === 0) return { grid, changed: 0, note: "画里没有合适的边框色" };
    const rings = colors.map(() => FRAME.ring[0] + rng.below(FRAME.ring[1] - FRAME.ring[0] + 1));
    const ids = new Set(backs.map(({ id }) => id));
    const changes = new Map<number, string>();
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const p = y * width + x;
        if (!ids.has(regions.ids[p] as number)) continue;
        const d = Math.min(x, y, width - 1 - x, height - 1 - y);
        let edge = 0;
        for (let k = 0; k < colors.length; k++) {
          edge += rings[k] as number;
          if (d < edge) {
            const c = colors[k] as string;
            if ((grid.rows[y] as string)[x] !== c) changes.set(p, c);
            break;
          }
        }
      }
    if (changes.size === 0) return { grid, changed: 0, note: "背景不在画布边上" };
    return {
      grid: paint(grid, changes),
      changed: changes.size,
      note: `背景加边框 ${colors.map((c, k) => `${c}×${rings[k]}`).join(" + ")}`,
    };
  },
};
