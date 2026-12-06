// 策略「明暗」（R65）：像素画的赛璐璐两级明暗——固定光向（左上来光），把大块背光的一圈换成同色系较暗的近色。整张
// 插画切格后，主体部件与背景常是大片平涂（最大块占比高、每行颜色少）；沿轮廓画出阴影，既打散大块、增加每行颜色，
// 又像有意画的阴影，不像随机换色。做法同像素画教程的「偏移轮廓」：
// - 只动大块：占全部珠子 > 6%，且「厚」（块内四邻都同块的格 ≥ 块的 40%）——细长的深色多半是描边，小块是眼睛、
//   高光等关键细节，都不动；
// - 主体部件（碰画布边少于 2 条）画形体阴影：沿右下方向走 1–s 格就出了本块的格（画布外算块内）成为背光面，s 约为
//   块外接框短边的 30%（1–5 格），背光面超过块的一半就收窄 s；
// - 背景（碰 2 条以上画布边）画投影：沿左上方向走 1–2 格碰到别的块（主体）的格成为投影，即主体投在背景右下的影子；
// - 背光面按 4 邻域众数平滑一次，不造孤点；
// - 暗色：同色系（无彩色配无彩色，有彩色色相角差 ≤ 35°）、与原色 CIEDE2000 色差在 [8, 25]、比原色暗 5–20（明度）、
//   与邻块色差 ≥ 12；颜色数不超尺寸上限；找不到时在画里已用色里放宽一档（色差 ≤ 35、暗 ≤ 35，白配浅灰一类），
//   还找不到的块跳过。块按大小从大到小处理，结果确定；
// - 回环给了落点（R65）时只处理落在落点里的块，背光面只取落点里的格。
import type { Grid } from "../image.ts";
import type { ArtSize } from "../sizes.ts";
import { labelRegions, neighbours, paint, pickColor, usedColors } from "./regions.ts";
import { inFocus, type ProcessFocus, type ProcessStrategy } from "./strategy.ts";

export const SHADE = {
  /** 被分明暗的块占全部珠子的下限（不含）。 */
  share: 0.06,
  /** 块内「四邻都同块」的格至少占块的比例（排除描边一类细长块）。 */
  solid: 0.4,
  /** 形体阴影的宽度：块外接框短边的比例、上下限（格）；背光面占块的上限。 */
  depth: 0.3,
  depth_range: [1, 5] as const,
  back_max: 0.5,
  /** 背景投影的长度（格）。 */
  cast: 2,
  /** 暗色与原色的色相角差上限（度）。 */
  family: 35,
  /** 暗色与原色的色差区间、比原色暗多少（明度）、与邻色的最小色差、色差目标。 */
  delta: [8, 25] as const,
  darker: [5, 20] as const,
  apart: 12,
  target: 15,
  /** 找不到近色时放宽一档（只在画里已用色里找）：色差上沿、最多暗多少。 */
  wide: { hi: 35, lightness: 35 },
} as const;

const percent = (v: number) => `${Math.round(v * 1000) / 10}%`;

export const shadeRegions: ProcessStrategy = {
  key: "shade_regions",
  version: 3,
  title: "明暗",
  variable: false,
  focusable: true,
  apply(grid: Grid, size: ArtSize, _rng, focus?: ProcessFocus) {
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
      const back = inFocus(
        block.edges >= 2 ? castShadow(id, block.cells, regions.ids, grid) : formShadow(block.cells, grid),
        focus,
      );
      if (back.length === 0) continue;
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
        family: SHADE.family,
        wide: SHADE.wide,
      });
      if (dark === null) continue;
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

/** 主体部件的形体阴影：沿右下走 1–s 格出了本块（画布外算块内）的格；超过块的一半就收窄 s。 */
function formShadow(cells: readonly number[], grid: Grid): number[] {
  const { width, height } = grid;
  const inBlock = new Set(cells);
  const xs = cells.map((p) => p % width);
  const ys = cells.map((p) => Math.floor(p / width));
  const short = Math.min(Math.max(...xs) - Math.min(...xs) + 1, Math.max(...ys) - Math.min(...ys) + 1);
  const [lo, hi] = SHADE.depth_range;
  for (let s = Math.min(hi, Math.max(lo, Math.round(short * SHADE.depth))); s >= lo; s--) {
    const back = cells.filter((p) => {
      const [x, y] = [p % width, Math.floor(p / width)];
      for (let t = 1; t <= s; t++) {
        const [nx, ny] = [x + t, y + t];
        if (nx >= width || ny >= height) return false;
        if (!inBlock.has(ny * width + nx)) return true;
      }
      return false;
    });
    if (back.length <= cells.length * SHADE.back_max) return smooth(cells, new Set(back), width);
  }
  return [];
}

/** 背景的投影：沿左上走 1–`SHADE.cast` 格碰到别的块（非空格）的格。 */
function castShadow(id: number, cells: readonly number[], ids: Int32Array, grid: Grid): number[] {
  const { width } = grid;
  const back = cells.filter((p) => {
    const [x, y] = [p % width, Math.floor(p / width)];
    for (let t = 1; t <= SHADE.cast; t++) {
      const [nx, ny] = [x - t, y - t];
      if (nx < 0 || ny < 0) return false;
      const other = ids[ny * width + nx] as number;
      if (other >= 0 && other !== id) return true;
    }
    return false;
  });
  return smooth(cells, new Set(back), width);
}

/** 按 4 邻域众数平滑一次（块内）：被三面背光围住的受光格并入，三面受光围住的背光格退出。 */
function smooth(cells: readonly number[], back: ReadonlySet<number>, width: number): number[] {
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
