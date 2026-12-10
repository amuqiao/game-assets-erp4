// 画面读数（B2-0006 §8.1）：画面给玩家多少选择、有没有大片色块、碎不碎。纯函数、确定；与出画种子无关。
//   choice         画面层模拟：每步从「从底边经空格能到达的颜色」里等概率挑一色，取它离底边最近的 min(Smax, 剩余) 颗
//                  （一次 BFS 穿过空格与本色格，近似 A3 的逐颗重找），记录每步可到达的颜色数，取全程均值；
//   bandChoice     同一模拟按进度分 `CHOICE_BANDS` 段（以该步之前已取走的珠子占比分段，开局 → 残局），每段的可到达
//                  颜色数均值：可选色按层取量（R65）；
//   narrow         同一模拟里可到达颜色数 ≤ 2 的步数占比；
//   occludedShare  自剥（B2-0006 §2）够不到的珠子占全部珠子；
//   topRegion      最大同色四连通块的珠数 ÷ 珠子数；
//   bigShare       珠数超过 `BIG_BLOCK_CARS` 车（× Smax）的同色四连通块，珠子合计 ÷ 珠子数（大片色块不止看最大一块）；
//   noise          四邻都不同色（空格与画外算不同）的珠子占比；
//   rowColors      每行颜色数（该行 ≥ 2 珠的颜色）的均值；只记录。
//   locked、leak   画面锁（`lock.ts`）：被单色围住、够不到底边的珠子占比与差一两格就封口的区域占比；只记录。
// 模拟不建车队与车位，只是画面的读数；对局手感由难度模型量。随机数取 `stream(0n, "picture:choice:<g>")`。
import { Geometry } from "../core/rules/board.ts";
import { stream } from "../spec/streams.ts";
import type { Grid } from "./grid.ts";
import { pictureLocks } from "./lock.ts";
import { selfPeel } from "./occlusion.ts";

/**
 * 画面层模拟的局数：画作属性、评估器与工具共用这一把尺子（R68）。256 局时同一张画的分段可选色抖动约 0.1 色（64 局时
 * 可差到 0.3 色），每张约 50 毫秒。
 */
export const PICTURE_GAMES = 256;
/** 「没得选」：可到达颜色数不超过它的步。 */
export const NARROW_CHOICES = 2;
/** 可选色按进度分几段（开局 → 残局）。 */
export const CHOICE_BANDS = 5;
/** 「大块」：珠数超过几车（× Smax）的同色连通块。 */
export const BIG_BLOCK_CARS = 2;

export interface PictureReadings {
  /** 两位小数。 */
  readonly choice: number;
  /** 每段的可选色（两位小数），长度 `CHOICE_BANDS`，开局在前。 */
  readonly bandChoice: readonly number[];
  /** 0–1，三位小数。 */
  readonly narrow: number;
  readonly occludedShare: number;
  readonly topRegion: number;
  readonly bigShare: number;
  readonly noise: number;
  /** 两位小数。 */
  readonly rowColors: number;
  /** 0–1，三位小数（B2-0006 §8.10）。 */
  readonly locked: number;
  readonly leak: number;
}

const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits;

/**
 * `games` 是画面层模拟的局数，默认 `PICTURE_GAMES`（全游戏一把尺子，只有测试传别的局数）。
 * 局数相同则结果相同（第 g 局的随机流只由 g 定，少几局就是多局的前几局）。
 */
export function pictureReadings(grid: Grid, seatCap: number, games = PICTURE_GAMES): PictureReadings {
  if (!Number.isSafeInteger(games) || games < 1) throw new RangeError(`games must be ≥ 1, got ${games}`);
  if (!Number.isSafeInteger(seatCap) || seatCap < 1) throw new RangeError(`seatCap must be ≥ 1, got ${seatCap}`);
  const geometry = new Geometry(grid.width, grid.height, grid.rows);
  const beads = geometry.beadCell.length;
  if (beads === 0) throw new RangeError("picture readings need at least one bead");
  let steps = 0;
  let choices = 0;
  let narrow = 0;
  const bandSum = new Array<number>(CHOICE_BANDS).fill(0);
  const bandSteps = new Array<number>(CHOICE_BANDS).fill(0);
  for (let g = 0; g < games; g++) {
    for (const [taken, count] of simulate(geometry, seatCap, g)) {
      steps++;
      choices += count;
      if (count <= NARROW_CHOICES) narrow++;
      const band = Math.min(CHOICE_BANDS - 1, Math.floor((taken / beads) * CHOICE_BANDS));
      bandSum[band] = (bandSum[band] as number) + count;
      bandSteps[band] = (bandSteps[band] as number) + 1;
    }
  }
  // 一段里没有步（一车取走的珠子跨过整段）时取前一段的值：可选色只会随进度变少，不会凭空变多。
  const bandChoice: number[] = [];
  for (let b = 0; b < CHOICE_BANDS; b++) {
    const n = bandSteps[b] as number;
    bandChoice.push(n > 0 ? round((bandSum[b] as number) / n, 2) : (bandChoice[b - 1] ?? round(choices / steps, 2)));
  }
  return {
    choice: round(choices / steps, 2),
    bandChoice,
    narrow: round(narrow / steps, 3),
    occludedShare: round(occludedBeads(geometry) / beads, 3),
    topRegion: round(largestRegion(geometry) / beads, 3),
    bigShare: round(bigBlockBeads(geometry, BIG_BLOCK_CARS * seatCap) / beads, 3),
    noise: round(isolatedBeads(geometry) / beads, 3),
    rowColors: round(meanRowColors(geometry), 2),
    ...pictureLocks(geometry),
  };
}

/**
 * 一局画面层模拟：返回每步 [此前已取走的珠子数, 可到达的颜色数]。「从底边经空格可达的空格」只增不减，按取走的珠子增量
 * 扩张，露出的珠子按颜色计数；取珠的 BFS 取够一车即停。结果与每步整图重算相同，只是不重复走已知的部分。
 */
function simulate(geometry: Geometry, seatCap: number, game: number): (readonly [number, number])[] {
  const { cells, width, height, neighbors, colorKeys } = geometry;
  const color = Int16Array.from(geometry.cellColor);
  const left = geometry.beadsByColor.map((own) => own.length);
  const rng = stream(0n, `picture:choice:${game}`);
  const reach = new Uint8Array(cells);
  const exposed = new Uint8Array(cells);
  const shown = new Int32Array(colorKeys.length);
  const seen = new Int32Array(cells).fill(-1);
  const queue = new Int32Array(cells);
  const counts: (readonly [number, number])[] = [];
  let remaining = geometry.beadCell.length;
  const bottom = (height - 1) * width;
  const expose = (cell: number) => {
    const c = color[cell] as number;
    if (c < 0 || exposed[cell] === 1) return;
    exposed[cell] = 1;
    shown[c] = (shown[c] as number) + 1;
  };
  /** 从一个刚连上底边的空格扩张可达区，顺带露出它碰到的珠子。 */
  const flood = (start: number) => {
    reach[start] = 1;
    let tail = 0;
    queue[tail++] = start;
    for (let head = 0; head < tail; head++) {
      const cell = queue[head] as number;
      for (let d = 0; d < 4; d++) {
        const next = neighbors[cell * 4 + d] as number;
        if (next < 0 || reach[next] === 1) continue;
        if ((color[next] as number) >= 0) expose(next);
        else {
          reach[next] = 1;
          queue[tail++] = next;
        }
      }
    }
  };
  for (let cell = bottom; cell < cells; cell++) expose(cell);
  for (let cell = bottom; cell < cells; cell++) if ((color[cell] as number) < 0 && reach[cell] === 0) flood(cell);
  for (let step = 0; remaining > 0; step++) {
    // 露出：底行珠子，或与「从底边经空格可达的空格」相邻的珠子。
    const open: number[] = [];
    for (let c = 0; c < shown.length; c++) if ((shown[c] as number) > 0) open.push(c);
    counts.push([geometry.beadCell.length - remaining, open.length]);
    const pick = open[rng.below(open.length)] as number;
    const take = Math.min(seatCap, left[pick] as number);
    // 取珠：从底行的空格或本色格出发，只走空格与本色格，按 BFS 先后取本色珠，取够即停。
    let head = 0;
    let tail = 0;
    for (let cell = bottom; cell < cells; cell++) {
      const c = color[cell] as number;
      if (c < 0 || c === pick) {
        seen[cell] = step;
        queue[tail++] = cell;
      }
    }
    const taken: number[] = [];
    while (head < tail && taken.length < take) {
      const cell = queue[head++] as number;
      if (color[cell] === pick) {
        taken.push(cell);
        if (taken.length === take) break;
      }
      for (let d = 0; d < 4; d++) {
        const next = neighbors[cell * 4 + d] as number;
        if (next < 0 || seen[next] === step) continue;
        const c = color[next] as number;
        if (c >= 0 && c !== pick) continue;
        seen[next] = step;
        queue[tail++] = next;
      }
    }
    // 本色够得到的不足一车时只取够得到的（车没坐满，与调研原型同口径）。
    for (const cell of taken) {
      color[cell] = -1;
      if (exposed[cell] === 1) {
        exposed[cell] = 0;
        shown[pick] = (shown[pick] as number) - 1;
      }
    }
    for (const cell of taken) {
      if (reach[cell] === 1) continue;
      let joined = cell >= bottom;
      for (let d = 0; d < 4 && !joined; d++) {
        const next = neighbors[cell * 4 + d] as number;
        joined = next >= 0 && reach[next] === 1;
      }
      if (joined) flood(cell);
    }
    left[pick] = (left[pick] as number) - taken.length;
    remaining -= taken.length;
  }
  return counts;
}

function occludedBeads(geometry: Geometry): number {
  let hidden = 0;
  geometry.beadsByColor.forEach((own, c) => {
    const seen = selfPeel(geometry, c);
    for (let j = 0; j < own.length; j++) if (seen[own[j] as number] !== 1) hidden++;
  });
  return hidden;
}

function largestRegion(geometry: Geometry): number {
  return Math.max(...regionSizes(geometry));
}

function bigBlockBeads(geometry: Geometry, above: number): number {
  return regionSizes(geometry).reduce((sum, n) => (n > above ? sum + n : sum), 0);
}

/** 每个同色四连通块的珠数。 */
export function regionSizes(geometry: Geometry): number[] {
  const { cells, cellColor, neighbors } = geometry;
  const seen = new Uint8Array(cells);
  const stack = new Int32Array(cells);
  const sizes: number[] = [];
  for (let start = 0; start < cells; start++) {
    const c = cellColor[start] as number;
    if (c < 0 || seen[start] === 1) continue;
    seen[start] = 1;
    let top = 0;
    stack[top++] = start;
    let size = 0;
    while (top > 0) {
      const cell = stack[--top] as number;
      size++;
      for (let d = 0; d < 4; d++) {
        const next = neighbors[cell * 4 + d] as number;
        if (next < 0 || seen[next] === 1 || cellColor[next] !== c) continue;
        seen[next] = 1;
        stack[top++] = next;
      }
    }
    sizes.push(size);
  }
  return sizes;
}

/** 孤立像素率（同读数 `noise`）：不跑画面层模拟，给素材评估用。 */
export function isolatedShare(grid: Grid): number {
  const geometry = new Geometry(grid.width, grid.height, grid.rows);
  const beads = geometry.beadCell.length;
  if (beads === 0) throw new RangeError("isolated share needs at least one bead");
  return round(isolatedBeads(geometry) / beads, 3);
}

function isolatedBeads(geometry: Geometry): number {
  const { cellColor, neighbors, beadCell } = geometry;
  let isolated = 0;
  for (let j = 0; j < beadCell.length; j++) {
    const cell = beadCell[j] as number;
    let same = false;
    for (let d = 0; d < 4 && !same; d++) {
      const next = neighbors[cell * 4 + d] as number;
      same = next >= 0 && cellColor[next] === cellColor[cell];
    }
    if (!same) isolated++;
  }
  return isolated;
}

function meanRowColors(geometry: Geometry): number {
  const { width, height, cellColor, colorKeys } = geometry;
  const perRow = new Int32Array(colorKeys.length);
  let total = 0;
  for (let y = 0; y < height; y++) {
    perRow.fill(0);
    for (let x = 0; x < width; x++) {
      const c = cellColor[y * width + x] as number;
      if (c >= 0) perRow[c] = (perRow[c] as number) + 1;
    }
    for (let c = 0; c < perRow.length; c++) if ((perRow[c] as number) >= 2) total++;
  }
  return total / height;
}
