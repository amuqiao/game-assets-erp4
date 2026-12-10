// 画面锁（B2-0006 §8.10，R67）：出口在底边，珠子按 4 邻经别的格出去；一种颜色若单独围出一块够不到底边的区域，它就是
// 这块的锁、这色的车就是钥匙（轮廓是最省的锁：1 格宽、一种颜色、天然闭合）。只量画面，不建车队与车位。
//   开局区   底部 r = max(1, round(画高 × `OPEN_SHARE`)) 行，当作已经取走：只量开局之后还锁着的（「深锁」）。贴着出口
//            的锁头几步就开（审查反例：倒数第二行一道横线能把上面整片记成锁住），不算。
//   前排色   开局区珠子里占 ≥ `FRONT_SHARE` 的颜色（背景、地面）：开局就会动，不算锁（否则包住主体的背景处处是锁）。
//   locked   对每个非前排色 c：把 c 当墙（开局区里的不算），从开局区按 4 邻扩散（别色与空格都可通行），够不到的别色
//            珠子记为被锁；至少被一色锁住的珠子 ÷ 全部珠子。
//   leak     对每个非前排色 c：把 c 的格做 3×3 闭运算（先膨胀后腐蚀，画外算非墙；结果并上原来的格，去掉开局区），
//            补上 1–2 格的断口后再当墙，新增被锁住的珠子（不含补上的格）÷ 全部珠子，取各色最大。
// 纯函数、确定，只做格网上的整数泛洪。
import type { Geometry } from "../core/rules/board.ts";

/** 前排色的门槛：在开局区珠子里的占比。 */
export const FRONT_SHARE = 0.25;
/** 开局区占画高的比例（38×52 为 3 行）。 */
export const OPEN_SHARE = 0.06;

/** 开局区的行数。 */
export const openRows = (height: number): number => Math.max(1, Math.round(height * OPEN_SHARE));

export interface PictureLocks {
  /** 0–1，三位小数。 */
  readonly locked: number;
  /** 0–1，三位小数。 */
  readonly leak: number;
}

const round3 = (value: number) => Math.round(value * 1000) / 1000;

/** 从开局区（`from` 号格起到末尾）按 4 邻经非墙格扩散，返回每格是否到达。 */
export function reach(geometry: Geometry, wall: Uint8Array, from: number): Uint8Array {
  const { cells, neighbors } = geometry;
  const seen = new Uint8Array(cells);
  const stack = new Int32Array(cells);
  let top = 0;
  for (let cell = from; cell < cells; cell++)
    if (wall[cell] === 0) {
      seen[cell] = 1;
      stack[top++] = cell;
    }
  while (top > 0) {
    const cell = stack[--top] as number;
    for (let d = 0; d < 4; d++) {
      const next = neighbors[cell * 4 + d] as number;
      if (next < 0 || seen[next] === 1 || wall[next] === 1) continue;
      seen[next] = 1;
      stack[top++] = next;
    }
  }
  return seen;
}

/** 3×3 闭运算（画外算非墙），并上原来的格。 */
function close(geometry: Geometry, wall: Uint8Array): Uint8Array {
  const { width, height, cells } = geometry;
  const at = (m: Uint8Array, x: number, y: number) =>
    x < 0 || y < 0 || x >= width || y >= height ? 0 : m[y * width + x];
  const grown = new Uint8Array(cells);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      let any = 0;
      for (let dy = -1; dy <= 1 && any === 0; dy++)
        for (let dx = -1; dx <= 1; dx++) if (at(wall, x + dx, y + dy) === 1) any = 1;
      grown[y * width + x] = any;
    }
  const out = new Uint8Array(cells);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (wall[i] === 1) {
        out[i] = 1;
        continue;
      }
      let all = 1;
      for (let dy = -1; dy <= 1 && all === 1; dy++)
        for (let dx = -1; dx <= 1; dx++) if (at(grown, x + dx, y + dy) === 0) all = 0;
      out[i] = all;
    }
  return out;
}

/** 开局区珠子里占比 ≥ `FRONT_SHARE` 的颜色编号。 */
export function frontColors(geometry: Geometry): Set<number> {
  const { width, height, cellColor, colorKeys } = geometry;
  const count = new Array<number>(colorKeys.length).fill(0);
  let beads = 0;
  for (let cell = (height - openRows(height)) * width; cell < width * height; cell++) {
    const c = cellColor[cell] as number;
    if (c < 0) continue;
    count[c] = (count[c] as number) + 1;
    beads++;
  }
  const front = new Set<number>();
  if (beads > 0)
    count.forEach((n, c) => {
      if (n / beads >= FRONT_SHARE) front.add(c);
    });
  return front;
}

export function pictureLocks(geometry: Geometry): PictureLocks {
  const { cells, cellColor, beadCell, colorKeys, width, height } = geometry;
  const beads = beadCell.length;
  const from = (height - openRows(height)) * width;
  if (beads === 0) throw new RangeError("picture locks need at least one bead");
  const front = frontColors(geometry);
  const locked = new Uint8Array(cells);
  let leak = 0;
  const wall = new Uint8Array(cells);
  for (let c = 0; c < colorKeys.length; c++) {
    if (front.has(c)) continue;
    for (let i = 0; i < cells; i++) wall[i] = i < from && cellColor[i] === c ? 1 : 0;
    const seen = reach(geometry, wall, from);
    const sealed = close(geometry, wall);
    sealed.fill(0, from);
    const seen2 = reach(geometry, sealed, from);
    let gained = 0;
    for (const cell of beadCell) {
      if (cell >= from || wall[cell] === 1) continue;
      const cut = seen[cell] === 0;
      if (cut) locked[cell] = 1;
      if (!cut && sealed[cell] === 0 && seen2[cell] === 0) gained++;
    }
    leak = Math.max(leak, gained / beads);
  }
  let n = 0;
  for (const cell of beadCell) if (locked[cell] === 1) n++;
  return { locked: round3(n / beads), leak: round3(leak) };
}
