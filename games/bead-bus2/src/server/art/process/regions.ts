// 加工策略共用的网格工具：4 邻接连通块标记（同 scikit-image `measure.label(connectivity=1)` 的口径，按行优先扫描编号，
// 结果确定）、块之间的邻接、调色板色的明度与色差。
import { EMPTY_CELL, PALETTE } from "../../../shared/palette.ts";
import { PALETTE_LAB, paletteDistance } from "../color.ts";
import type { Grid } from "../image.ts";

const INDEX = new Map(PALETTE.map((c, i) => [c.key, i]));

/** 调色板键 → 序号；不是调色板键即缺陷。 */
export function paletteIndex(key: string): number {
  const i = INDEX.get(key);
  if (i === undefined) throw new Error(`not a palette key: ${key}`);
  return i;
}

/** CIELAB 明度 L*。 */
export const lightness = (key: string): number => (PALETTE_LAB[paletteIndex(key)] as readonly number[])[0] as number;

/** CIELAB 彩度 C* 与色相角 h（度）。 */
function chromaHue(key: string): readonly [number, number] {
  const [, a, b] = PALETTE_LAB[paletteIndex(key)] as readonly number[];
  return [Math.hypot(a as number, b as number), ((Math.atan2(b as number, a as number) * 180) / Math.PI + 360) % 360];
}

/** 彩度低于它算无彩色（黑白灰）。 */
const NEUTRAL_CHROMA = 15;

/**
 * 同色系：无彩色只配无彩色；有彩色配有彩色且色相角差 ≤ `maxHue` 度（明暗、地面这类「同一物体的深浅」用，免得白脸
 * 配出桃色阴影）。
 */
export function sameFamily(from: string, to: string, maxHue: number): boolean {
  const [fc, fh] = chromaHue(from);
  const [tc, th] = chromaHue(to);
  if (fc < NEUTRAL_CHROMA || tc < NEUTRAL_CHROMA) return fc < NEUTRAL_CHROMA && tc < NEUTRAL_CHROMA;
  const d = Math.abs(fh - th);
  return Math.min(d, 360 - d) <= maxHue;
}

/** 两个调色板键的 CIEDE2000 色差。 */
export const keyDistance = (a: string, b: string): number => paletteDistance(paletteIndex(a), paletteIndex(b));

export interface Regions {
  /** 每格所属块的编号（空格为 -1）。 */
  readonly ids: Int32Array;
  /** 每块的格数、颜色、碰到几条画布边（0–4）、格位（升序）。 */
  readonly blocks: readonly {
    readonly size: number;
    readonly color: string;
    readonly edges: number;
    readonly cells: readonly number[];
  }[];
}

/** 4 邻接同色连通块。 */
export function labelRegions(grid: Grid): Regions {
  const { width, height } = grid;
  const cells = grid.rows.join("");
  const ids = new Int32Array(width * height).fill(-1);
  const blocks: { size: number; color: string; edges: number; cells: number[] }[] = [];
  for (let start = 0; start < cells.length; start++) {
    const color = cells[start] as string;
    if (color === EMPTY_CELL || (ids[start] as number) >= 0) continue;
    const id = blocks.length;
    const block = { size: 0, color, edges: 0, cells: [] as number[] };
    let touched = 0;
    const stack = [start];
    ids[start] = id;
    while (stack.length > 0) {
      const p = stack.pop() as number;
      block.cells.push(p);
      const [x, y] = [p % width, Math.floor(p / width)];
      touched |= (x === 0 ? 1 : 0) | (y === 0 ? 2 : 0) | (x === width - 1 ? 4 : 0) | (y === height - 1 ? 8 : 0);
      for (const [nx, ny] of [
        [x - 1, y],
        [x + 1, y],
        [x, y - 1],
        [x, y + 1],
      ] as const) {
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const q = ny * width + nx;
        if ((ids[q] as number) >= 0 || cells[q] !== color) continue;
        ids[q] = id;
        stack.push(q);
      }
    }
    block.cells.sort((a, b) => a - b);
    block.size = block.cells.length;
    block.edges = [1, 2, 4, 8].filter((bit) => (touched & bit) !== 0).length;
    blocks.push(block);
  }
  return { ids, blocks };
}

/** 背景判据（R65）：碰 2 条以上画布边、贴边的格至少占画布周长的这个比例（主体常只是一角碰边）。 */
export const BACKGROUND_BORDER = 0.12;

/** 这一块是不是背景：纹样、点缀、边框只加在背景上。 */
export function isBackground(block: Regions["blocks"][number], grid: Grid): boolean {
  if (block.edges < 2) return false;
  const { width, height } = grid;
  const border = block.cells.filter((p) => {
    const [x, y] = [p % width, Math.floor(p / width)];
    return x === 0 || y === 0 || x === width - 1 || y === height - 1;
  }).length;
  return border >= BACKGROUND_BORDER * (2 * (width + height) - 4);
}

/** 无彩色（彩度低于 `NEUTRAL_CHROMA`）。 */
export const isNeutral = (key: string): boolean => chromaHue(key)[0] < NEUTRAL_CHROMA;

/** 一块的 4 邻接邻块编号（升序）。 */
export function neighbours(regions: Regions, grid: Grid, id: number): number[] {
  const { width, height } = grid;
  const found = new Set<number>();
  for (const p of regions.blocks[id]?.cells ?? []) {
    const [x, y] = [p % width, Math.floor(p / width)];
    for (const [nx, ny] of [
      [x - 1, y],
      [x + 1, y],
      [x, y - 1],
      [x, y + 1],
    ] as const) {
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const other = regions.ids[ny * width + nx] as number;
      if (other >= 0 && other !== id) found.add(other);
    }
  }
  return [...found].sort((a, b) => a - b);
}

/** 网格里出现的颜色（调色板序）。 */
export const usedColors = (grid: Grid): string[] =>
  [...new Set(grid.rows.join("").replaceAll(EMPTY_CELL, ""))].sort((a, b) => paletteIndex(a) - paletteIndex(b));

/** 改写若干格的颜色，返回新网格。 */
export function paint(grid: Grid, changes: ReadonlyMap<number, string>): Grid {
  if (changes.size === 0) return grid;
  const cells = [...grid.rows.join("")];
  for (const [p, color] of changes) cells[p] = color;
  const rows: string[] = [];
  for (let y = 0; y < grid.height; y++) rows.push(cells.slice(y * grid.width, (y + 1) * grid.width).join(""));
  return { width: grid.width, height: grid.height, rows };
}

/**
 * 给一块挑替代色：与原色色差在 [lo, hi] 内、明度差不超过 `lightness`（给了 `darker` 时改为「比原色暗」且暗多少在
 * `darker` 区间内）、与每个邻块颜色色差 ≥ `apart`，不等于 `avoid` 里的颜色；颜色已用满上限时只能从已用色里挑。按
 * 「色差离目标最近 → 调色板序号小」取一个，没有可用的返回 null。
 */
export function pickColor(options: {
  readonly from: string;
  readonly neighbours: readonly string[];
  readonly used: ReadonlySet<string>;
  readonly max: number;
  readonly lo: number;
  readonly hi: number;
  readonly target: number;
  readonly apart: number;
  readonly lightness: number;
  readonly avoid?: ReadonlySet<string>;
  /** 只要更暗的颜色：原色明度 − 候选明度在这个区间内（给了就不看 `lightness`）。 */
  readonly darker?: readonly [number, number];
  /** 只要同色系（`sameFamily`）的颜色，值为色相角差上限（度）。 */
  readonly family?: number;
  /**
   * 放宽一档（R65）：豆子调色板只有 25 色，白、藏青、天蓝一类常没有近色。按上面的条件找不到时，只在画里已用的颜色里
   * 再找一次，色差上沿换成 `hi`、明度差上限换成 `lightness`（有 `darker` 时暗多少的上沿也换成它）。
   */
  readonly wide?: { readonly hi: number; readonly lightness: number };
}): string | null {
  const found = pickOnce(options, null);
  if (found !== null || options.wide === undefined) return found;
  return pickOnce(options, options.wide);
}

function pickOnce(
  options: Parameters<typeof pickColor>[0],
  wide: { readonly hi: number; readonly lightness: number } | null,
): string | null {
  const { from, neighbours: around, used, max, lo, target, apart, avoid } = options;
  const hi = wide?.hi ?? options.hi;
  const fromL = lightness(from);
  let best: { key: string; score: number } | null = null;
  for (const c of PALETTE) {
    if (c.key === from || avoid?.has(c.key) || (wide !== null && !used.has(c.key))) continue;
    if (!used.has(c.key) && used.size >= max) continue;
    const d = keyDistance(from, c.key);
    if (d < lo || d > hi) continue;
    const drop = fromL - lightness(c.key);
    const darker = options.darker;
    const span = wide?.lightness ?? options.lightness;
    if (darker === undefined ? Math.abs(drop) > span : drop < darker[0] || drop > (wide?.lightness ?? darker[1]))
      continue;
    if (options.family !== undefined && !sameFamily(from, c.key, options.family)) continue;
    if (around.some((n) => n === c.key || keyDistance(n, c.key) < apart)) continue;
    const score = Math.abs(d - target);
    if (best === null || score < best.score) best = { key: c.key, score };
  }
  return best?.key ?? null;
}
