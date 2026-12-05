// 策略「明暗」（R65）：像素画的赛璐璐两级明暗——固定光向（左上来光），把大块背光一侧的带状区域换成同色系较暗的
// 近色。整张插画切格后，主体部件与背景常是大片平涂（最大块占比高、每行颜色少）；按光向分出受光面与背光面，既打散
// 大块、增加每行颜色，又像有意画的阴影，不像随机换色。
// - 只动大块：占全部珠子 > 6%，且「厚」（块内四邻都同块的格 ≥ 块的 40%）——细长的深色多半是描边，小块是眼睛、
//   高光等关键细节，都不动；
// - 带：块内各格按 x + y（左上来光，离光越远越大）排序，最远的 35% 成为背光面，再按 4 邻域众数平滑一次，不造孤点；
// - 暗色：与原色 CIEDE2000 色差在 [8, 25]、比原色暗 5–20（明度）、与邻块色差 ≥ 12；颜色数不超尺寸上限；找不到
//   近色的块跳过。块按大小从大到小处理，结果确定。
import type { Grid } from "../image.ts";
import type { ArtSize } from "../sizes.ts";
import { labelRegions, neighbours, paint, pickColor, usedColors } from "./regions.ts";
import type { ProcessStrategy } from "./strategy.ts";

export const SHADE = {
  /** 被分明暗的块占全部珠子的下限（不含）。 */
  share: 0.06,
  /** 块内「四邻都同块」的格至少占块的比例（排除描边一类细长块）。 */
  solid: 0.4,
  /** 背光面占块的比例。 */
  back: 0.35,
  /** 暗色与原色的色差区间、比原色暗多少（明度）、与邻色的最小色差、色差目标。 */
  delta: [8, 25] as const,
  darker: [5, 20] as const,
  apart: 12,
  target: 15,
} as const;

const percent = (v: number) => `${Math.round(v * 1000) / 10}%`;

export const shadeRegions: ProcessStrategy = {
  key: "shade_regions",
  version: 1,
  title: "明暗",
  variable: false,
  apply(grid: Grid, size: ArtSize) {
    const { width } = grid;
    const regions = labelRegions(grid);
    const beads = regions.blocks.reduce((sum, b) => sum + b.size, 0);
    const order = regions.blocks
      .map((block, id) => ({ block, id }))
      .filter(
        ({ block }) => block.size / beads > SHADE.share && solidShare(block.cells, regions.ids, width) >= SHADE.solid,
      )
      .sort((a, b) => b.block.size - a.block.size || a.id - b.id);
    if (order.length === 0) return { grid, changed: 0, note: "没有可分明暗的大块" };

    const used = new Set(usedColors(grid));
    const changes = new Map<number, string>();
    const notes: string[] = [];
    for (const { block, id } of order) {
      const around = neighbours(regions, grid, id).map((n) => regions.blocks[n]?.color as string);
      const dark = pickColor({
        from: block.color,
        neighbours: around,
        used,
        max: size.colors.max,
        lo: SHADE.delta[0],
        hi: SHADE.delta[1],
        target: SHADE.target,
        apart: SHADE.apart,
        lightness: 0,
        darker: SHADE.darker,
      });
      if (dark === null) continue;
      const back = backSide(block.cells, width);
      if (back.length === 0) continue;
      used.add(dark);
      for (const p of back) changes.set(p, dark);
      notes.push(`${block.color}（${percent(block.size / beads)}）→ 背光 ${dark}`);
    }
    if (changes.size === 0) return { grid, changed: 0, note: "大块都没有合适的暗色" };
    return { grid: paint(grid, changes), changed: changes.size, note: `左上来光：${notes.join("；")}` };
  },
};

/** 块内四邻都属于同一块的格占块的比例。 */
function solidShare(cells: readonly number[], ids: Int32Array, width: number): number {
  const height = ids.length / width;
  let inner = 0;
  for (const p of cells) {
    const x = p % width;
    const y = Math.floor(p / width);
    const id = ids[p];
    if (x > 0 && x < width - 1 && y > 0 && y < height - 1)
      if (ids[p - 1] === id && ids[p + 1] === id && ids[p - width] === id && ids[p + width] === id) inner += 1;
  }
  return inner / cells.length;
}

/** 背光面：按 x + y 从大到小取块的 `SHADE.back`（同值按格位），再按 4 邻域众数平滑一次。 */
function backSide(cells: readonly number[], width: number): number[] {
  const ranked = [...cells].sort((a, b) => {
    const da = (a % width) + Math.floor(a / width);
    const db = (b % width) + Math.floor(b / width);
    return db - da || a - b;
  });
  const back = new Set(ranked.slice(0, Math.round(cells.length * SHADE.back)));
  const inBlock = new Set(cells);
  const smoothed = new Set(back);
  for (const p of cells) {
    const x = p % width;
    const around = [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width].filter((q) => inBlock.has(q));
    const backVotes = around.filter((q) => back.has(q)).length;
    const frontVotes = around.length - backVotes;
    if (back.has(p) && frontVotes >= 3) smoothed.delete(p);
    if (!back.has(p) && backVotes >= 3) smoothed.add(p);
  }
  return cells.filter((p) => smoothed.has(p));
}
