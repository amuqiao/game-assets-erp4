// 程序生图的首版做法（B2-0016 §5）：取色 → 分区 → 镜像 → 着色 → 描边，全部由一个候选种子的独立子流决定，同种子同图。
//   取色   从调色板按色差（CIEDE2000）最远点取 `colors` 色：先按子流洗牌，第一色取洗牌后的首色，之后每次取与已选色
//          最小色差最大的一色（平局取洗牌序在前的）。`outline ≥ 1` 时其中最深（L* 最小）的一色作墙色，不参加着色。
//   分区   在（`mirror` 时左 19 列的）网格上撒 `regions` 个不重合的点，每点生长速度 exp(weight_sigma × 标准正态)；多源
//          最短路按区域生长（四邻，每步代价 1 ÷ 速度，只从已归属的格向外扩），每格归最先到达的点，平局取点序号小者——
//          块必连通。
//   镜像   `mirror` 时把左半镜像到右半（38 宽无中线，跨轴的两格属同一块的左右两半，同色）。
//   着色   块的邻接图上做 Potts 模型的 Gibbs 采样（`GIBBS_ROUNDS` 轮，每块按 exp(β × 同色邻块数) 抽色，β = `coupling`）；
//          之后有未用的颜色，就按序号把它指派给「块数最多的颜色里可保留内核最大的一块」（不描边时仍选最小块）（平局取色序号小、块序号小），直到每色一块。
//   描边   1：每对四邻异色格里改一格为墙色——竖向改上格，横向改离中轴远的那格（左右对称不被破坏）；2：两格都改。
// 描边吃空某块、某色因此消失时不补，交出时如实报颜色数（链路据此拒收）。
import { EMPTY_CELL, PALETTE } from "../../../shared/core/palette.ts";
import { SplitMix64, splitMix64 } from "../../../shared/core/random.ts";
import { PALETTE_LAB, paletteDistance } from "../color.ts";
import type { Grid } from "../image.ts";
import { type Knobs, unit } from "./knobs.ts";

/** Gibbs 采样的轮数。 */
export const GIBBS_ROUNDS = 30;

export interface Generated {
  readonly grid: Grid;
  /** 墙色键；不描边时为 null。 */
  readonly wall: string | null;
  /** 选用的颜色键（含墙色），按调色板序。 */
  readonly palette: readonly string[];
  /** 网格里实际出现的颜色数。 */
  readonly colors: number;
}

/** 四个子流：取色、撒点、着色，以及速度（撒点之后另起，免得改速度分布牵动点位）。 */
function streams(seed: bigint) {
  const [palette, points, speeds, coloring] = splitMix64(seed, 4).map((s) => new SplitMix64(s)) as [
    SplitMix64,
    SplitMix64,
    SplitMix64,
    SplitMix64,
  ];
  return { palette, points, speeds, coloring };
}

function shuffled(n: number, rng: SplitMix64): number[] {
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = rng.below(i + 1);
    [order[i], order[j]] = [order[j] as number, order[i] as number];
  }
  return order;
}

/** 色差最远点取色，返回调色板序号。 */
function pickPalette(k: number, rng: SplitMix64): number[] {
  const order = shuffled(PALETTE.length, rng);
  const chosen = [order[0] as number];
  while (chosen.length < k) {
    let best = -1;
    let bestGap = -1;
    for (const i of order) {
      if (chosen.includes(i)) continue;
      const gap = Math.min(...chosen.map((j) => paletteDistance(i, j)));
      if (gap > bestGap) {
        best = i;
        bestGap = gap;
      }
    }
    chosen.push(best);
  }
  return chosen;
}

/** 标准正态（Box–Muller）。 */
const normal = (rng: SplitMix64) => Math.sqrt(-2 * Math.log(1 - unit(rng))) * Math.cos(2 * Math.PI * unit(rng));

/** 二叉堆：按（到达时间, 点序号）出队。 */
class Queue {
  private readonly items: [number, number, number][] = [];
  get size() {
    return this.items.length;
  }
  private less(a: [number, number, number], b: [number, number, number]) {
    return a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
  }
  push(item: [number, number, number]) {
    const h = this.items;
    h.push(item);
    let i = h.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.less(h[i] as [number, number, number], h[p] as [number, number, number])) break;
      [h[i], h[p]] = [h[p] as [number, number, number], h[i] as [number, number, number]];
      i = p;
    }
  }
  pop(): [number, number, number] {
    const h = this.items;
    const top = h[0] as [number, number, number];
    const last = h.pop() as [number, number, number];
    if (h.length > 0) {
      h[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < h.length && this.less(h[l] as [number, number, number], h[m] as [number, number, number])) m = l;
        if (r < h.length && this.less(h[r] as [number, number, number], h[m] as [number, number, number])) m = r;
        if (m === i) break;
        [h[i], h[m]] = [h[m] as [number, number, number], h[i] as [number, number, number]];
        i = m;
      }
    }
    return top;
  }
}

/** 区域生长的分区：每格的点序号。 */
export function partition(
  width: number,
  height: number,
  points: readonly number[],
  speeds: readonly number[],
): Int32Array {
  const owner = new Int32Array(width * height).fill(-1);
  const queue = new Queue();
  points.forEach((cell, p) => {
    queue.push([0, p, cell]);
  });
  while (queue.size > 0) {
    const [time, p, cell] = queue.pop();
    if (owner[cell] !== -1) continue;
    owner[cell] = p;
    const x = cell % width;
    const step = 1 / (speeds[p] as number);
    const next = [x > 0 ? cell - 1 : -1, x < width - 1 ? cell + 1 : -1, cell - width, cell + width];
    for (const n of next) if (n >= 0 && n < width * height && owner[n] === -1) queue.push([time + step, p, n]);
  }
  return owner;
}

/** 块的邻接表（四邻，去重，按块序号排）。 */
function adjacency(owner: Int32Array, width: number, height: number, blocks: number): number[][] {
  const sets = Array.from({ length: blocks }, () => new Set<number>());
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const a = owner[y * width + x] as number;
      const right = x < width - 1 ? (owner[y * width + x + 1] as number) : a;
      const down = y < height - 1 ? (owner[(y + 1) * width + x] as number) : a;
      for (const b of [right, down])
        if (b !== a) {
          sets[a]?.add(b);
          sets[b]?.add(a);
        }
    }
  return sets.map((s) => [...s].sort((a, b) => a - b));
}

/** Potts Gibbs 着色，再把未用的颜色指派出去。 */
function colorBlocks(
  neighbors: readonly number[][],
  priorities: readonly number[],
  colors: number,
  beta: number,
  rng: SplitMix64,
): number[] {
  const color = neighbors.map(() => rng.below(colors));
  const weights = new Float64Array(colors);
  for (let round = 0; round < GIBBS_ROUNDS; round++)
    for (let b = 0; b < neighbors.length; b++) {
      weights.fill(0);
      for (const n of neighbors[b] as number[])
        weights[color[n] as number] = (weights[color[n] as number] as number) + 1;
      let total = 0;
      for (let c = 0; c < colors; c++) {
        weights[c] = Math.exp(beta * (weights[c] as number));
        total += weights[c] as number;
      }
      let r = unit(rng) * total;
      let c = 0;
      while (c < colors - 1 && r >= (weights[c] as number)) {
        r -= weights[c] as number;
        c++;
      }
      color[b] = c;
    }
  for (;;) {
    const count = new Array<number>(colors).fill(0);
    for (const c of color) count[c] = (count[c] as number) + 1;
    const unused = count.indexOf(0);
    if (unused < 0) return color;
    const most = count.indexOf(Math.max(...count));
    let largest = -1;
    color.forEach((c, b) => {
      if (c === most && (largest < 0 || (priorities[b] as number) > (priorities[largest] as number))) largest = b;
    });
    color[largest] = unused;
  }
}

/** 按旋钮与候选种子出一张铺满的网格。 */
export function generate(width: number, height: number, knobs: Knobs, seed: bigint): Generated {
  const rng = streams(seed);
  const chosen = pickPalette(knobs.colors, rng.palette);
  const wallIndex =
    knobs.outline_width === 0
      ? null
      : chosen.reduce((dark, i) => ((PALETTE_LAB[i]?.[0] ?? 0) < (PALETTE_LAB[dark]?.[0] ?? 0) ? i : dark));
  const fill = chosen.filter((i) => i !== wallIndex);

  const half = knobs.symmetry === "mirror" ? width / 2 : width;
  if (!Number.isInteger(half)) throw new RangeError(`mirror needs an even width, got ${width}`);
  const cells = half * height;
  if (knobs.regions > cells) throw new RangeError(`${knobs.regions} seed points exceed ${cells} cells`);
  const points = shuffled(cells, rng.points).slice(0, knobs.regions);
  const speeds = points.map(() => Math.exp(knobs.weight_sigma * normal(rng.speeds)));
  const owner = partition(half, height, points, speeds);
  // 描边前量每块至少距异块一格的内核。缺色时优先分配给可保留的块，避免把唯一用色放在会被墙吃掉的单格岛上。
  const sizes = new Array<number>(points.length).fill(0);
  const cores = new Array<number>(points.length).fill(0);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < half; x++) {
      const at = y * half + x;
      const p = owner[at] as number;
      sizes[p] = (sizes[p] as number) + 1;
      const neighbors = [
        x > 0 ? at - 1 : at,
        x + 1 < half ? at + 1 : at,
        y > 0 ? at - half : at,
        y + 1 < height ? at + half : at,
      ];
      if (neighbors.every((n) => owner[n] === p)) cores[p] = (cores[p] as number) + 1;
    }
  const blockColor = colorBlocks(
    adjacency(owner, half, height, points.length),
    knobs.outline_width === 0 ? sizes.map((n) => -n) : cores,
    fill.length,
    knobs.coupling,
    rng.coloring,
  );

  // 整幅的调色板序号；镜像时右半取左半对称位置。
  const at = new Int32Array(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const hx = x < half ? x : width - 1 - x;
      at[y * width + x] = fill[blockColor[owner[y * half + hx] as number] as number] as number;
    }
  if (wallIndex !== null) {
    const wall = new Uint8Array(width * height);
    const center = (width - 1) / 2;
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        if (x < width - 1 && at[i] !== at[i + 1]) {
          const far = Math.abs(x - center) >= Math.abs(x + 1 - center) ? i : i + 1;
          wall[far] = 1;
          if (knobs.outline_width === 2) wall[far === i ? i + 1 : i] = 1;
        }
        if (y < height - 1 && at[i] !== at[i + width]) {
          wall[i] = 1;
          if (knobs.outline_width === 2) wall[i + width] = 1;
        }
      }
    for (let i = 0; i < wall.length; i++) if (wall[i] === 1) at[i] = wallIndex;
  }

  const rows = Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) => (PALETTE[at[y * width + x] as number] as { key: string }).key).join(""),
  );
  const used = new Set(rows.join("").replaceAll(EMPTY_CELL, ""));
  return {
    grid: { width, height, rows },
    wall: wallIndex === null ? null : (PALETTE[wallIndex] as { key: string }).key,
    palette: [...chosen].sort((a, b) => a - b).map((i) => (PALETTE[i] as { key: string }).key),
    colors: used.size,
  };
}
