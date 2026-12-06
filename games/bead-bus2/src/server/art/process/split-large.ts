// 策略「拆块」（R64，R65 放宽）：铺满的画常有一整片单色背景，切格后是一个超大连通块，每行颜色少、可选色少。把它按
// 种子切成 2–4 份，除最大的一份外换成相近色（同一片背景的深浅变化），只动这一块：
// - 只拆碰到 2 条以上画布边的最大块（多半是背景；贴底的主体身体只碰 1 条），且占全部珠子 > 10%；回环给了落点
//   （R65）时改为拆落点里格数最多的这种块、只切它落在落点里的部分（至少 `focus_min` 格）；
// - 切法是种子点的 Voronoi 分区（同 scikit-image `segmentation.slic` 之前的种子划分思路，这里只要几份）：种子之间
//   横向距离不小于纵向的一半，分界线就是竖向或斜向（横切几乎不增加每行颜色数）；分完按 4 邻域众数平滑一次，
//   不造孤点；每份 ≥ 全部珠子的 3%，否则换一组种子（至多 24 次）；
// - 新颜色与原色同色系（无彩色配无彩色，有彩色色相角差 ≤ 40°）、CIEDE2000 色差在 [8, 25]、明度差 ≤ 10，与邻块和
//   其他新颜色色差 ≥ 15；颜色数不超尺寸上限。
//   色差目标在 [10, 22] 里按种子取，所以变体之间配色也不同。找不到时在画里已用色里放宽一档（色差 ≤ 32、明度差 ≤ 25，
//   同色系不变）；还找不到就把那一份并回原色。
import type { SplitMix64 } from "../../../shared/random.ts";
import type { Grid } from "../image.ts";
import type { ArtSize } from "../sizes.ts";
import { labelRegions, neighbours, paint, pickColor, usedColors } from "./regions.ts";
import { inFocus, type ProcessFocus, type ProcessStrategy } from "./strategy.ts";

export const SPLIT = {
  /** 被拆的块至少碰几条画布边。 */
  edges: 2,
  /** 新颜色与原色的色相角差上限（度）。 */
  family: 40,
  /** 被拆的块占全部珠子的下限（不含）。 */
  share: 0.1,
  /** 每份占全部珠子的下限。 */
  part: 0.03,
  /** 有落点时，块落在落点里至少几格。 */
  focus_min: 40,
  /** 换种子的次数上限。 */
  tries: 24,
  /** 新颜色与原色的色差区间、明度差上限、与邻色的最小色差。 */
  delta: [8, 25] as const,
  lightness: 10,
  apart: 15,
  /** 找不到近色时放宽一档（只在画里已用色里找）：色差上沿、明度差上限。 */
  wide: { hi: 32, lightness: 25 },
} as const;

const percent = (v: number) => `${Math.round(v * 1000) / 10}%`;

export const splitLarge: ProcessStrategy = {
  key: "split_large",
  version: 4,
  title: "拆块",
  variable: true,
  focusable: true,
  apply(grid: Grid, size: ArtSize, rng: SplitMix64, focus?: ProcessFocus) {
    const { width } = grid;
    const regions = labelRegions(grid);
    const beads = regions.blocks.reduce((sum, b) => sum + b.size, 0);
    let target = -1;
    let most = 0;
    regions.blocks.forEach((b, id) => {
      const n = inFocus(b.cells, focus).length;
      if (b.edges >= SPLIT.edges && n > most) [target, most] = [id, n];
    });
    const block = regions.blocks[target];
    const big = focus === undefined ? (block?.size ?? 0) / beads > SPLIT.share : most >= SPLIT.focus_min;
    if (block === undefined || !big) return { grid, changed: 0, note: "没有可拆的大块" };
    const cells = inFocus(block.cells, focus);

    const partMin = Math.ceil(SPLIT.part * beads);
    const parts = Math.min(2 + rng.below(3), Math.floor(cells.length / partMin));
    if (parts < 2) return { grid, changed: 0, note: "大块不够分" };
    const xy = (p: number) => [p % width, Math.floor(p / width)] as const;
    let assignment: Int8Array | null = null;
    for (let attempt = 0; attempt < SPLIT.tries && assignment === null; attempt++) {
      const seeds = Array.from({ length: parts }, () => xy(cells[rng.below(cells.length)] as number));
      const upright = seeds.every(([ax, ay], i) =>
        seeds.slice(i + 1).every(([bx, by]) => Math.abs(ax - bx) * 2 >= Math.abs(ay - by) && (ax !== bx || ay !== by)),
      );
      if (!upright) continue;
      const nearest = new Int8Array(cells.length);
      cells.forEach((p, k) => {
        const [x, y] = xy(p);
        let best = 0;
        let bestD = Number.POSITIVE_INFINITY;
        seeds.forEach(([sx, sy], s) => {
          const d = (x - sx) ** 2 + (y - sy) ** 2;
          if (d < bestD) [best, bestD] = [s, d];
        });
        nearest[k] = best;
      });
      const smoothed = smooth(cells, nearest, width, parts);
      const counts = Array.from({ length: parts }, (_, s) => smoothed.filter((v) => v === s).length);
      if (counts.every((n) => n >= partMin)) assignment = smoothed;
    }
    if (assignment === null) return { grid, changed: 0, note: "找不到合适的切法" };

    const done = assignment;
    const counts = Array.from({ length: parts }, (_, s) => done.filter((v) => v === s).length);
    const keep = counts.indexOf(Math.max(...counts));
    const around = neighbours(regions, grid, target).map((id) => regions.blocks[id]?.color as string);
    const used = new Set(usedColors(grid));
    const colors: string[] = [];
    const changes = new Map<number, string>();
    for (let s = 0; s < parts; s++) {
      if (s === keep) continue;
      const color = pickColor({
        from: block.color,
        neighbours: [...around, ...colors],
        used,
        max: size.colors.max,
        lo: SPLIT.delta[0],
        hi: SPLIT.delta[1],
        target: 10 + rng.below(13),
        apart: SPLIT.apart,
        lightness: SPLIT.lightness,
        family: SPLIT.family,
        wide: SPLIT.wide,
      });
      if (color === null) continue;
      colors.push(color);
      used.add(color);
      cells.forEach((p, k) => {
        if (done[k] === s) changes.set(p, color);
      });
    }
    if (colors.length === 0) return { grid, changed: 0, note: "没有合适的相近色" };
    return {
      grid: paint(grid, changes),
      changed: changes.size,
      note: `最大块（${block.color}，占 ${percent(block.size / beads)}）拆成 ${colors.length + 1} 份，新色 ${colors.join("、")}`,
    };
  },
};

/** 4 邻域众数平滑一次：块内一格的块内邻居里，有 ≥ 3 个属于同一份且不是它自己那份，就改到那份。 */
function smooth(cells: readonly number[], part: Int8Array, width: number, parts: number): Int8Array {
  const index = new Map(cells.map((p, k) => [p, k]));
  const out = Int8Array.from(part);
  cells.forEach((p, k) => {
    const votes = new Array<number>(parts).fill(0);
    const x = p % width;
    for (const q of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) {
      const j = q < 0 ? undefined : index.get(q);
      if (j !== undefined) votes[part[j] as number] = (votes[part[j] as number] as number) + 1;
    }
    const top = votes.indexOf(Math.max(...votes));
    if (top !== part[k] && (votes[top] as number) >= 3) out[k] = top;
  });
  return out;
}
