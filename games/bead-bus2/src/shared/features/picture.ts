// 画面读数（B2-0006 §8.1，RS-21）：画面给玩家多少选择、有没有大片色块、碎不碎。纯函数、确定；与出画种子无关。
//   choice         画面层模拟：每步从「从底边经空格能到达的颜色」里等概率挑一色，取它离底边最近的 min(Smax, 剩余) 颗
//                  （一次 BFS 穿过空格与本色格，近似 A3 的逐颗重找），记录每步可到达的颜色数，取全程均值；
//   narrow         同一模拟里可到达颜色数 ≤ 2 的步数占比；
//   occludedShare  自剥（B2-0006 §2）够不到的珠子占全部珠子；
//   topRegion      最大同色四连通块的珠数 ÷ 珠子数；
//   noise          四邻都不同色（空格与画外算不同）的珠子占比；
//   rowColors      每行颜色数（该行 ≥ 2 珠的颜色）的均值，只记录。
// 模拟不建车队与车位，只是画面的读数；对局手感由难度模型量。随机数取 `stream(0n, "picture:choice:<g>")`。
import { Geometry } from "../rules/board.ts";
import { stream } from "../spec/streams.ts";
import type { Grid } from "./index.ts";
import { selfPeel } from "./occlusion.ts";

/** 画面层模拟的局数。 */
export const PICTURE_GAMES = 64;
/** 「没得选」：可到达颜色数不超过它的步。 */
export const NARROW_CHOICES = 2;

export interface PictureReadings {
  /** 两位小数。 */
  readonly choice: number;
  /** 0–1，三位小数。 */
  readonly narrow: number;
  readonly occludedShare: number;
  readonly topRegion: number;
  readonly noise: number;
  /** 两位小数，只记录。 */
  readonly rowColors: number;
}

const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits;

export function pictureReadings(grid: Grid, seatCap: number): PictureReadings {
  if (!Number.isSafeInteger(seatCap) || seatCap < 1) throw new RangeError(`seatCap must be ≥ 1, got ${seatCap}`);
  const geometry = new Geometry(grid.width, grid.height, grid.rows);
  const beads = geometry.beadCell.length;
  if (beads === 0) throw new RangeError("picture readings need at least one bead");
  let steps = 0;
  let choices = 0;
  let narrow = 0;
  for (let g = 0; g < PICTURE_GAMES; g++) {
    for (const count of simulate(geometry, seatCap, g)) {
      steps++;
      choices += count;
      if (count <= NARROW_CHOICES) narrow++;
    }
  }
  return {
    choice: round(choices / steps, 2),
    narrow: round(narrow / steps, 3),
    occludedShare: round(occludedBeads(geometry) / beads, 3),
    topRegion: round(largestRegion(geometry) / beads, 3),
    noise: round(isolatedBeads(geometry) / beads, 3),
    rowColors: round(meanRowColors(geometry), 2),
  };
}

/** 一局画面层模拟：返回每步可到达的颜色数。 */
function simulate(geometry: Geometry, seatCap: number, game: number): number[] {
  const { cells, width, height, neighbors, colorKeys } = geometry;
  const color = Int16Array.from(geometry.cellColor);
  const left = geometry.beadsByColor.map((own) => own.length);
  const rng = stream(0n, `picture:choice:${game}`);
  const dist = new Int32Array(cells);
  const queue = new Int32Array(cells);
  const front = new Uint8Array(colorKeys.length);
  const counts: number[] = [];
  let remaining = geometry.beadCell.length;
  const bottom = (height - 1) * width;
  while (remaining > 0) {
    // 露出：底行珠子，或与「从底边经空格可达的空格」相邻的珠子。
    front.fill(0);
    dist.fill(-1);
    let head = 0;
    let tail = 0;
    for (let cell = bottom; cell < cells; cell++) {
      const c = color[cell] as number;
      if (c < 0) {
        dist[cell] = 0;
        queue[tail++] = cell;
      } else front[c] = 1;
    }
    while (head < tail) {
      const cell = queue[head++] as number;
      for (let d = 0; d < 4; d++) {
        const next = neighbors[cell * 4 + d] as number;
        if (next < 0 || (dist[next] as number) >= 0) continue;
        dist[next] = 0;
        const c = color[next] as number;
        if (c < 0) queue[tail++] = next;
        else front[c] = 1;
      }
    }
    const open: number[] = [];
    for (let c = 0; c < front.length; c++) if (front[c] === 1) open.push(c);
    counts.push(open.length);
    const pick = open[rng.below(open.length)] as number;
    const take = Math.min(seatCap, left[pick] as number);
    // 取珠：从底行的空格或本色格出发，只走空格与本色格，按 BFS 先后取本色珠。
    dist.fill(-1);
    head = 0;
    tail = 0;
    for (let cell = bottom; cell < cells; cell++) {
      const c = color[cell] as number;
      if (c < 0 || c === pick) {
        dist[cell] = 0;
        queue[tail++] = cell;
      }
    }
    const taken: number[] = [];
    while (head < tail) {
      const cell = queue[head++] as number;
      if (color[cell] === pick && taken.length < take) taken.push(cell);
      for (let d = 0; d < 4; d++) {
        const next = neighbors[cell * 4 + d] as number;
        if (next < 0 || (dist[next] as number) >= 0) continue;
        const c = color[next] as number;
        if (c >= 0 && c !== pick) continue;
        dist[next] = 0;
        queue[tail++] = next;
      }
    }
    // 本色够得到的不足一车时只取够得到的（车没坐满，与 RS-21 原型同口径）。
    for (const cell of taken) color[cell] = -1;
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
  const { cells, cellColor, neighbors } = geometry;
  const seen = new Uint8Array(cells);
  const stack = new Int32Array(cells);
  let best = 0;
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
    if (size > best) best = size;
  }
  return best;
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
