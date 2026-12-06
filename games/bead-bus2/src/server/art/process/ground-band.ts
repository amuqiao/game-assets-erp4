// 策略「地面」（R65）：纯色背景从底边连到整张画，玩法上这一色能自己从底边剥完（B2-0006 §2），画面遮挡占比低、
// 手感松。插画常见的做法是给主体脚下一条地面或阴影带：把贴底的最大块在底部一条（约画高 15%，至少 2 行）换成同色系
// 较暗的近色，上方的背景就要等地面剥开才够得到，像有意画的地面，不像随机换色。
// - 只动贴底边、碰 2 条以上画布边、占全部珠子 > 6% 的最大块（多半是背景；贴底的主体身体只碰底边）；主体与细节不动；
// - 带是水平的：块内 y ≥ 带的上沿的格全部换色，所以这一块的底行格都在带里，上方部分不再碰底边；
// - 地面色：同色系（色相角差 ≤ 40°）、与原色 CIEDE2000 色差在 [8, 25]、比原色暗 3–25（明度）、与邻块色差 ≥ 12；
//   颜色数不超尺寸上限；找不到近色就不动。结果确定；
// - 回环给了落点（R65）时只在落点是开局一段（贴底）时做，地面带只取落点里的格。
import type { Grid } from "../image.ts";
import type { ArtSize } from "../sizes.ts";
import { labelRegions, neighbours, paint, pickColor, usedColors } from "./regions.ts";
import { inFocus, type ProcessFocus, type ProcessStrategy } from "./strategy.ts";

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
  apply(grid: Grid, size: ArtSize, _rng, focus?: ProcessFocus) {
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
