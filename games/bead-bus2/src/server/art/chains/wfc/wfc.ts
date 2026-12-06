// 重叠模型波函数坍缩（WFC，Overlapping model；Maxim Gumin 2016，mxgmn/WaveFunctionCollapse 的 `OverlappingModel` +
// `Model`，MIT）。纯函数、确定：样例位图 → N×N 模式（可选 8 种对称变换，同模式计权重）→ 四方向相容表（重叠区一致）→
// 波（每格还可选哪些模式）→ 最小熵观察 + 传播，直到全部坍缩或出现矛盾。
// 与原实现一致的机制：
//   - 传播用 compatible 计数：`compatible[格][模式][方向]` = 该方向邻格里还能支持它的模式数；邻格禁掉一个模式时，按相容表
//     给对面的计数减一，减到 0 即禁掉（ban），入栈继续传播（AC-4 式支持计数，不重复扫描整表）。
//   - ban 同时更新该格的权重和、w·log w 和与香农熵，观察时取熵最小的未定格（加微小噪声打破平局）、按权重抽一个模式。
//   - 非周期输出时，只观察放得下整个模式的格（x + N ≤ 宽、y + N ≤ 高），出图时右、下边缘取模式内的偏移；周期输出则环绕。
//   - 起始时禁掉在某方向没有任何相容邻居的模式（原实现 `Clear`）。
// 与原实现的差异：平局噪声每次运行预抽一张（每格一个数），不是每次比较现抽——避免每步数千次随机数，结果仍由种子决定。
// 重启策略由调用方决定（原 Program 也是在外层换种子重试有限次）：本函数一次运行，矛盾返回 null。
import type { SplitMix64 } from "../../../../shared/random.ts";

/** 样例：调色板键写的行（等长，非空）。 */
export interface WfcSample {
  readonly rows: readonly string[];
}

export interface WfcModelOptions {
  /** 模式边长 N（2–4）。 */
  readonly n: number;
  /** 样例按环面取窗（右、下边缘接回左、上）。 */
  readonly periodicInput: boolean;
  /** 用几种对称变换（1–8：原样、反射、旋转……，顺序同原实现）。 */
  readonly symmetry: number;
}

/** 学到的模型：颜色表、模式（N×N 颜色下标）、权重与四方向相容表。 */
export interface WfcModel {
  readonly n: number;
  readonly colors: readonly string[];
  readonly patterns: readonly Uint8Array[];
  readonly weights: Float64Array;
  /** `propagator[d][t]`：模式 t 在方向 d 的邻格可取的模式。方向序 左、下、右、上（同原实现 dx、dy）。 */
  readonly propagator: readonly (readonly Int32Array[])[];
}

const DX = [-1, 0, 1, 0] as const;
const DY = [0, 1, 0, -1] as const;
const OPPOSITE = [2, 3, 0, 1] as const;

/** 从样例学模式与相容表。 */
export function overlappingModel(sample: WfcSample, options: WfcModelOptions): WfcModel {
  const { n, periodicInput, symmetry } = options;
  if (!Number.isInteger(n) || n < 2 || n > 4) throw new RangeError(`n must be 2..4, got ${n}`);
  if (!Number.isInteger(symmetry) || symmetry < 1 || symmetry > 8)
    throw new RangeError(`symmetry must be 1..8, got ${symmetry}`);
  const sy = sample.rows.length;
  const sx = sample.rows[0]?.length ?? 0;
  if (sx === 0 || sample.rows.some((r) => r.length !== sx))
    throw new RangeError("sample rows must be non-empty and equal");
  const colors: string[] = [];
  const bitmap = new Uint8Array(sx * sy);
  for (let y = 0; y < sy; y++)
    for (let x = 0; x < sx; x++) {
      const key = (sample.rows[y] as string)[x] as string;
      let c = colors.indexOf(key);
      if (c < 0) {
        c = colors.length;
        colors.push(key);
      }
      bitmap[x + y * sx] = c;
    }
  const make = (f: (x: number, y: number) => number) => {
    const p = new Uint8Array(n * n);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) p[x + y * n] = f(x, y);
    return p;
  };
  const rotate = (p: Uint8Array) => make((x, y) => p[n - 1 - y + x * n] as number);
  const reflect = (p: Uint8Array) => make((x, y) => p[n - 1 - x + y * n] as number);

  const index = new Map<string, number>();
  const patterns: Uint8Array[] = [];
  const weights: number[] = [];
  const xmax = periodicInput ? sx : sx - n + 1;
  const ymax = periodicInput ? sy : sy - n + 1;
  if (xmax < 1 || ymax < 1) throw new RangeError(`sample ${sx}x${sy} is smaller than n=${n}`);
  for (let y = 0; y < ymax; y++)
    for (let x = 0; x < xmax; x++) {
      const ps: Uint8Array[] = new Array(8);
      ps[0] = make((dx, dy) => bitmap[((x + dx) % sx) + ((y + dy) % sy) * sx] as number);
      ps[1] = reflect(ps[0]);
      ps[2] = rotate(ps[0]);
      ps[3] = reflect(ps[2]);
      ps[4] = rotate(ps[2]);
      ps[5] = reflect(ps[4]);
      ps[6] = rotate(ps[4]);
      ps[7] = reflect(ps[6]);
      for (let k = 0; k < symmetry; k++) {
        const p = ps[k] as Uint8Array;
        const key = p.join(",");
        const at = index.get(key);
        if (at === undefined) {
          index.set(key, patterns.length);
          patterns.push(p);
          weights.push(1);
        } else weights[at] = (weights[at] as number) + 1;
      }
    }

  const agrees = (p1: Uint8Array, p2: Uint8Array, dx: number, dy: number) => {
    const xmin = Math.max(dx, 0);
    const xm = dx < 0 ? dx + n : n;
    const ymin = Math.max(dy, 0);
    const ym = dy < 0 ? dy + n : n;
    for (let y = ymin; y < ym; y++)
      for (let x = xmin; x < xm; x++) if (p1[x + n * y] !== p2[x - dx + n * (y - dy)]) return false;
    return true;
  };
  const propagator = [0, 1, 2, 3].map((d) =>
    patterns.map((p1) => {
      const list: number[] = [];
      patterns.forEach((p2, t2) => {
        if (agrees(p1, p2, DX[d] as number, DY[d] as number)) list.push(t2);
      });
      return Int32Array.from(list);
    }),
  );
  return { n, colors, patterns, weights: Float64Array.from(weights), propagator };
}

export interface WfcRunOptions {
  readonly width: number;
  readonly height: number;
  /** 输出按环面相接。 */
  readonly periodic: boolean;
}

const unit = (rng: SplitMix64) => Number(rng.next() >> 11n) / 2 ** 53;

/** 一次运行：成功返回输出行（调色板键），矛盾返回 null。 */
export function wfcRun(model: WfcModel, options: WfcRunOptions, rng: SplitMix64): string[] | null {
  const { width: mx, height: my, periodic } = options;
  const { n, weights, propagator } = model;
  const t = model.patterns.length;
  const cells = mx * my;
  const wave = new Uint8Array(cells * t).fill(1);
  const compatible = new Int32Array(cells * t * 4);
  const sumsOfOnes = new Int32Array(cells).fill(t);
  const sumsOfWeights = new Float64Array(cells);
  const sumsOfWlw = new Float64Array(cells);
  const entropies = new Float64Array(cells);
  const wlw = weights.map((w) => w * Math.log(w));
  let sumW = 0;
  let sumWlw = 0;
  for (let k = 0; k < t; k++) {
    sumW += weights[k] as number;
    sumWlw += wlw[k] as number;
  }
  const startingEntropy = Math.log(sumW) - sumWlw / sumW;
  sumsOfWeights.fill(sumW);
  sumsOfWlw.fill(sumWlw);
  entropies.fill(startingEntropy);
  for (let i = 0; i < cells; i++)
    for (let k = 0; k < t; k++)
      for (let d = 0; d < 4; d++)
        compatible[(i * t + k) * 4 + d] = (propagator[OPPOSITE[d] as number] as Int32Array[])[k]?.length as number;
  const stack = new Int32Array(cells * t * 2);
  let stackSize = 0;
  const noise = Float64Array.from({ length: cells }, () => 1e-6 * unit(rng));
  const fits = (i: number) => periodic || ((i % mx) + n <= mx && Math.floor(i / mx) + n <= my);
  let contradiction = false;

  const ban = (i: number, k: number) => {
    wave[i * t + k] = 0;
    const base = (i * t + k) * 4;
    compatible[base] = 0;
    compatible[base + 1] = 0;
    compatible[base + 2] = 0;
    compatible[base + 3] = 0;
    stack[stackSize * 2] = i;
    stack[stackSize * 2 + 1] = k;
    stackSize++;
    sumsOfOnes[i] = (sumsOfOnes[i] as number) - 1;
    if (sumsOfOnes[i] === 0 && fits(i)) contradiction = true;
    sumsOfWeights[i] = (sumsOfWeights[i] as number) - (weights[k] as number);
    sumsOfWlw[i] = (sumsOfWlw[i] as number) - (wlw[k] as number);
    const sum = sumsOfWeights[i] as number;
    entropies[i] = Math.log(sum) - (sumsOfWlw[i] as number) / sum;
  };

  const propagate = (): boolean => {
    while (stackSize > 0) {
      stackSize--;
      const i1 = stack[stackSize * 2] as number;
      const t1 = stack[stackSize * 2 + 1] as number;
      const x1 = i1 % mx;
      const y1 = Math.floor(i1 / mx);
      for (let d = 0; d < 4; d++) {
        let x2 = x1 + (DX[d] as number);
        let y2 = y1 + (DY[d] as number);
        if (!periodic && (x2 < 0 || y2 < 0 || x2 + n > mx || y2 + n > my)) continue;
        if (x2 < 0) x2 += mx;
        else if (x2 >= mx) x2 -= mx;
        if (y2 < 0) y2 += my;
        else if (y2 >= my) y2 -= my;
        const i2 = x2 + y2 * mx;
        const p = (propagator[d] as Int32Array[])[t1] as Int32Array;
        for (let l = 0; l < p.length; l++) {
          const t2 = p[l] as number;
          const at = (i2 * t + t2) * 4 + d;
          compatible[at] = (compatible[at] as number) - 1;
          if (compatible[at] === 0) ban(i2, t2);
        }
      }
    }
    return !contradiction;
  };

  // 起始：禁掉在某个（存在邻格的）方向上没有相容邻居的模式。
  for (let y = 0; y < my; y++)
    for (let x = 0; x < mx; x++) {
      const i = x + y * mx;
      if (!fits(i)) continue;
      for (let k = 0; k < t; k++) {
        const none = (d: number) => ((propagator[d] as Int32Array[])[k] as Int32Array).length === 0;
        if (
          ((periodic || x < mx - n) && none(2)) ||
          ((periodic || y > 0) && none(3)) ||
          ((periodic || x > 0) && none(0)) ||
          ((periodic || y < my - n) && none(1))
        )
          ban(i, k);
      }
    }
  if (stackSize > 0 && !propagate()) return null;

  const distribution = new Float64Array(t);
  for (;;) {
    let min = 1e4;
    let node = -1;
    for (let i = 0; i < cells; i++) {
      if (!fits(i)) continue;
      if ((sumsOfOnes[i] as number) > 1) {
        const e = (entropies[i] as number) + (noise[i] as number);
        if (e < min) {
          min = e;
          node = i;
        }
      }
    }
    if (node < 0) break;
    let total = 0;
    for (let k = 0; k < t; k++) {
      const w = wave[node * t + k] === 1 ? (weights[k] as number) : 0;
      distribution[k] = w;
      total += w;
    }
    let r = unit(rng) * total;
    let chosen = -1;
    for (let k = 0; k < t; k++) {
      const w = distribution[k] as number;
      if (w === 0) continue;
      chosen = k;
      if (r < w) break;
      r -= w;
    }
    for (let k = 0; k < t; k++) if (wave[node * t + k] === 1 && k !== chosen) ban(node, k);
    if (!propagate()) return null;
  }

  const observed = new Int32Array(cells).fill(-1);
  for (let i = 0; i < cells; i++) {
    if (!fits(i)) continue;
    for (let k = 0; k < t; k++)
      if (wave[i * t + k] === 1) {
        observed[i] = k;
        break;
      }
    if ((observed[i] as number) < 0) return null;
  }
  const rows: string[] = [];
  for (let y = 0; y < my; y++) {
    let row = "";
    const dy = periodic || y < my - n + 1 ? 0 : y - (my - n);
    for (let x = 0; x < mx; x++) {
      const dx = periodic || x < mx - n + 1 ? 0 : x - (mx - n);
      const pattern = model.patterns[observed[x - dx + (y - dy) * mx] as number] as Uint8Array;
      row += model.colors[pattern[dx + dy * n] as number];
    }
    rows.push(row);
  }
  return rows;
}
