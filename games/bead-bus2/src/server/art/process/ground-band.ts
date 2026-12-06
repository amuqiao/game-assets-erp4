import { labelRegions, neighbours, paint, pickColor, usedColors } from "./regions.ts";
import { inFocus, type ProcessInput, type ProcessStrategy } from "./strategy.ts";

export const GROUND = {
  /** 被换成地面的块占全部珠子的下限（不含）。 */
  share: 0.06,
  /** 地面带高占画高的比例与最少行数。 */
  rows: 0.15,
  min_rows: 2,
  /** 地面色与原色的色差区间、比原色暗多少（明度）、与邻色的最小色差、色差目标。 */
  delta: [8, 25] as const,
  darker: [3, 25] as const,
  family: 40,
  apart: 12,
  target: 14,
} as const;

export const groundBand: ProcessStrategy = {
  key: "ground_band",
  version: 2,
  title: "地面",
  variable: false,
  focusable: true,
  apply({ grid, size, focus }: ProcessInput) {
    if (focus !== undefined && focus.band !== 0) return { grid, changed: 0, note: "落点不在贴底的一段" };
    const { width, height } = grid;
    const regions = labelRegions(grid);
    const beads = regions.blocks.reduce((sum, b) => sum + b.size, 0);
    const bottom = (height - 1) * width;
    let target = -1;
    regions.blocks.forEach((b, id) => {
      const touches = b.cells.some((p) => p >= bottom);
      const big = b.size / beads > GROUND.share && b.edges >= 2;
      if (touches && big && (target < 0 || b.size > (regions.blocks[target]?.size ?? 0))) target = id;
    });
    const block = regions.blocks[target];
    if (block === undefined) return { grid, changed: 0, note: "没有贴底的大块" };
    const top = height - Math.max(GROUND.min_rows, Math.round(height * GROUND.rows));
    const band = inFocus(
      block.cells.filter((p) => Math.floor(p / width) >= top),
      focus,
    );
    if (band.length === block.size) return { grid, changed: 0, note: "贴底的大块整个都在地面带里" };
    const ground = pickColor({
      from: block.color,
      neighbours: neighbours(regions, grid, target).map((n) => regions.blocks[n]?.color as string),
      used: new Set(usedColors(grid)),
      max: size.colors.max,
      lo: GROUND.delta[0],
      hi: GROUND.delta[1],
      target: GROUND.target,
      apart: GROUND.apart,
      lightness: 0,
      darker: GROUND.darker,
      family: GROUND.family,
    });
    if (ground === null) return { grid, changed: 0, note: "没有合适的地面色" };
    return {
      grid: paint(grid, new Map(band.map((p) => [p, ground]))),
      changed: band.length,
      note: `${block.color} 底部 ${height - top} 行 → 地面 ${ground}`,
    };
  },
};
