// 像素画链路「程序角色」「花纹 + 图标」共用的小件：种子随机取值、明度阶（ramp）、画布、闭合描边、泊松盘采样。
// 明度阶照像素画 shading 的通行做法：每种材质三阶「亮 / 本色 / 暗」，按光照方向取阶，不靠混色。
import type { SplitMix64 } from "../../../../shared/random.ts";

/** `[0, 1)` 的均匀数（取 SplitMix64 高 53 位）。 */
export const unit = (rng: SplitMix64) => Number(rng.next() >> 11n) / 2 ** 53;
export const between = (rng: SplitMix64, lo: number, hi: number) => lo + (hi - lo) * unit(rng);
export const pickOne = <T>(rng: SplitMix64, items: readonly T[]): T => items[rng.below(items.length)] as T;
export const chance = (rng: SplitMix64, p: number) => unit(rng) < p;

/** Fisher–Yates 洗牌（不改原数组）。 */
export function shuffled<T>(rng: SplitMix64, items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = rng.below(i + 1);
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

/** 材质的三阶明度（调色板键）：亮、本色、暗。 */
export interface Ramp {
  readonly hi: string;
  readonly base: string;
  readonly lo: string;
}

const ramp = (hi: string, base: string, lo: string): Ramp => ({ hi, base, lo });

/** 主体材质：可爱角色常见的饱和色或奶油色，每阶都是调色板里同色相的邻色。 */
export const BODY_RAMPS: readonly Ramp[] = [
  ramp("T", "Y", "g"), // 粉
  ramp("w", "v", "t"), // 橙
  ramp("w", "x", "v"), // 黄
  ramp("w", "u", "s"), // 棕褐
  ramp("u", "s", "o"), // 棕
  ramp("y", "B", "A"), // 绿
  ramp("G", "E", "A"), // 青
  ramp("G", "J", "K"), // 蓝
  ramp("L", "R", "K"), // 紫
  ramp("f", "f", "d"), // 白
  ramp("f", "d", "b"), // 灰
  ramp("r", "l", "g"), // 红
];

/** 副材质（肚皮、内耳、嘴套）：浅色。 */
export const PATCH_RAMPS: readonly Ramp[] = [ramp("f", "w", "r"), ramp("f", "f", "d"), ramp("f", "T", "Y")];

/** 描边色：深色，主体外圈与部件间的线。 */
export const OUTLINE_KEYS = ["a", "a", "o"] as const;

/** 画布：行优先的调色板键数组。 */
export class Canvas {
  readonly cells: string[];
  readonly width: number;
  readonly height: number;
  constructor(width: number, height: number, fill: string) {
    this.width = width;
    this.height = height;
    this.cells = Array.from({ length: width * height }, () => fill);
  }
  inside(x: number, y: number) {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }
  get(x: number, y: number) {
    return this.cells[y * this.width + x] as string;
  }
  set(x: number, y: number, key: string) {
    if (this.inside(x, y)) this.cells[y * this.width + x] = key;
  }
  rows(): string[] {
    return Array.from({ length: this.height }, (_, y) =>
      this.cells.slice(y * this.width, (y + 1) * this.width).join(""),
    );
  }
}

const N8 = [
  [-1, -1],
  [0, -1],
  [1, -1],
  [-1, 0],
  [1, 0],
  [-1, 1],
  [0, 1],
  [1, 1],
] as const;
export const N4 = [
  [0, -1],
  [-1, 0],
  [1, 0],
  [0, 1],
] as const;

/**
 * 掩码外圈（pixel-sprite-generator 的 generateEdges 做法）：不在掩码里、但邻格有掩码格的格。`neighbors` 取 4 时外圈是
 * 像素画的「单像素线」（八连通，斜向一步一格），取 8 时是四连通的粗线；两种在四邻意义下都把里外隔开（八连通闭曲线分开
 * 四连通的里与外），描边因此没有缺口。
 */
export function outerRing(mask: Uint8Array, width: number, height: number, neighbors: 4 | 8 = 4): Uint8Array {
  const ring = new Uint8Array(width * height);
  const around = neighbors === 4 ? N4 : N8;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (mask[y * width + x] === 1) continue;
      for (const [dx, dy] of around) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx >= 0 && ny >= 0 && nx < width && ny < height && mask[ny * width + nx] === 1) {
          ring[y * width + x] = 1;
          break;
        }
      }
    }
  return ring;
}

/**
 * 泊松盘采样（Bridson 2007；实现照 fast-2d-poisson-disk-sampling：格边长 r/√2、每格至多一点、活动表随机取点、
 * 在环上试 `tries` 次、失败即从活动表移出）。第一点由调用方给，结果按生成顺序。
 */
export function poissonDisk(
  width: number,
  height: number,
  radius: number,
  rng: SplitMix64,
  first: readonly [number, number],
  tries = 30,
): [number, number][] {
  const cell = radius / Math.SQRT2;
  const gw = Math.ceil(width / cell);
  const gh = Math.ceil(height / cell);
  const grid = new Int32Array(gw * gh).fill(-1);
  const points: [number, number][] = [];
  const active: number[] = [];
  const add = (p: [number, number]) => {
    grid[Math.floor(p[1] / cell) * gw + Math.floor(p[0] / cell)] = points.length;
    active.push(points.length);
    points.push(p);
  };
  const free = (x: number, y: number) => {
    const gx = Math.floor(x / cell);
    const gy = Math.floor(y / cell);
    for (let j = Math.max(0, gy - 2); j <= Math.min(gh - 1, gy + 2); j++)
      for (let i = Math.max(0, gx - 2); i <= Math.min(gw - 1, gx + 2); i++) {
        const k = grid[j * gw + i] as number;
        if (k < 0) continue;
        const q = points[k] as [number, number];
        if ((q[0] - x) ** 2 + (q[1] - y) ** 2 < radius * radius) return false;
      }
    return true;
  };
  add([first[0], first[1]]);
  while (active.length > 0) {
    const slot = rng.below(active.length);
    const p = points[active[slot] as number] as [number, number];
    let placed = false;
    for (let t = 0; t < tries; t++) {
      const angle = 2 * Math.PI * unit(rng);
      const dist = radius * (1 + unit(rng));
      const x = p[0] + Math.cos(angle) * dist;
      const y = p[1] + Math.sin(angle) * dist;
      if (x < 0 || y < 0 || x >= width || y >= height || !free(x, y)) continue;
      add([x, y]);
      placed = true;
      break;
    }
    if (!placed) {
      active[slot] = active[active.length - 1] as number;
      active.pop();
    }
  }
  return points;
}
