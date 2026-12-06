// 「元胞斑块」链路的核心（纯函数、确定）：多状态多数表决元胞自动机生成斑块场。
// 出处：洞穴生成常用的二值平滑规则 B5678/S45678（4-5 规则；Johnson、Yannakakis、Togelius 2010《Cellular automata
// for real-time generation of infinite cave levels》）与它的多状态推广——多数表决规则（Vichniac 1984 的 voting rule）：
// 每格看自己与 8 邻（Moore 邻域）共 9 格，某个标签得票 ≥ `threshold` 就变成它，否则保持。两个标签、门槛 5 时，内部格
// 正是 B5678/S45678：死格有 ≥5 个活邻居才生，活格连自己 ≥5 票、即 ≥4 个活邻居才存活。边界外的格不计票（不环绕；
// 洞穴生成常把界外当墙，这里不偏向任何标签）。
// 斑块尺度用逐级放大控制（洞穴生成的常见做法，也同 Minecraft 地形层的 zoom 层）：先在 1/2^levels 的粗网格上随机取标签、
// 平滑；每级放大 2 倍（最近邻），交界处的格按 `jitter` 概率改成随机一个邻格的标签，再平滑若干轮——斑块边缘圆而不规则，
// 不会对齐成方格。
import type { SplitMix64 } from "../../../../shared/random.ts";

export interface PatchOptions {
  readonly width: number;
  readonly height: number;
  /** 标签数（2 以上）。 */
  readonly labels: number;
  /** 放大级数（0 起）：斑块的典型尺度约 2^levels 格。 */
  readonly levels: number;
  /** 每级放大后，交界格改成随机邻格标签的概率（0–1）。 */
  readonly jitter: number;
  /** 每级的表决轮数。 */
  readonly iterations: number;
  /** 变成某标签需要的最少票数（9 格里，5 即过半）。 */
  readonly threshold: number;
  /** 初值各标签的相对权重；不给即均匀。 */
  readonly weights?: readonly number[];
}

const unit = (rng: SplitMix64) => Number(rng.next() >> 11n) / 2 ** 53;

/** 多数表决若干轮（导出给单元测试核对规则）。 */
export function vote(field: Uint8Array, w: number, h: number, labels: number, threshold: number, rounds: number) {
  const votes = new Int32Array(labels);
  let cur = field;
  for (let round = 0; round < rounds; round++) {
    const next = new Uint8Array(cur.length);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        votes.fill(0);
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
            const l = cur[nx + ny * w] as number;
            votes[l] = (votes[l] as number) + 1;
          }
        const own = cur[x + y * w] as number;
        let best = own;
        for (let l = 0; l < labels; l++) if ((votes[l] as number) > (votes[best] as number)) best = l;
        next[x + y * w] = (votes[best] as number) >= threshold ? best : own;
      }
    cur = next;
  }
  return cur;
}

/** 斑块场：每格一个标签（0 起）。 */
export function patchField(options: PatchOptions, rng: SplitMix64): Uint8Array {
  const { width, height, labels, levels, jitter, iterations, threshold, weights } = options;
  if (labels < 2 || labels > 255) throw new RangeError(`labels must be 2..255, got ${labels}`);
  if (!Number.isInteger(levels) || levels < 0 || levels > 6) throw new RangeError(`levels must be 0..6, got ${levels}`);
  if (weights !== undefined && (weights.length !== labels || weights.some((w) => !(w >= 0))))
    throw new RangeError("weights must have one non-negative entry per label");
  const total = weights?.reduce((a, b) => a + b, 0) ?? labels;
  const draw = () => {
    if (weights === undefined) return rng.below(labels);
    let r = unit(rng) * total;
    for (let l = 0; l < labels; l++) {
      r -= weights[l] as number;
      if (r < 0) return l;
    }
    return labels - 1;
  };
  let w = Math.ceil(width / 2 ** levels) + 1;
  let h = Math.ceil(height / 2 ** levels) + 1;
  let field = vote(Uint8Array.from({ length: w * h }, draw), w, h, labels, threshold, iterations);
  for (let level = 0; level < levels; level++) {
    const w2 = w * 2;
    const h2 = h * 2;
    const up = new Uint8Array(w2 * h2);
    for (let y = 0; y < h2; y++) for (let x = 0; x < w2; x++) up[x + y * w2] = field[(x >> 1) + (y >> 1) * w] as number;
    const jittered = Uint8Array.from(up);
    for (let y = 0; y < h2; y++)
      for (let x = 0; x < w2; x++) {
        const own = up[x + y * w2] as number;
        const around: number[] = [];
        for (const [nx, ny] of [
          [x - 1, y],
          [x + 1, y],
          [x, y - 1],
          [x, y + 1],
        ] as const)
          if (nx >= 0 && ny >= 0 && nx < w2 && ny < h2 && up[nx + ny * w2] !== own)
            around.push(up[nx + ny * w2] as number);
        if (around.length > 0 && unit(rng) < jitter) jittered[x + y * w2] = around[rng.below(around.length)] as number;
      }
    field = vote(jittered, w2, h2, labels, threshold, iterations);
    w = w2;
    h = h2;
  }
  // 裁到目标尺寸，起点按种子错开，避免总从同一角对齐。
  const ox = rng.below(w - width + 1);
  const oy = rng.below(h - height + 1);
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) out[x + y * width] = field[x + ox + (y + oy) * w] as number;
  return out;
}

/** 四连通区域编号（同标签相连为一区），返回每格的区域号与区域数。 */
export function regions(field: Uint8Array, width: number, height: number): { id: Int32Array; count: number } {
  const id = new Int32Array(field.length).fill(-1);
  let count = 0;
  const queue: number[] = [];
  for (let start = 0; start < field.length; start++) {
    if (id[start] !== -1) continue;
    id[start] = count;
    queue.length = 0;
    queue.push(start);
    for (let head = 0; head < queue.length; head++) {
      const at = queue[head] as number;
      const x = at % width;
      const y = Math.floor(at / width);
      for (const [nx, ny] of [
        [x - 1, y],
        [x + 1, y],
        [x, y - 1],
        [x, y + 1],
      ] as const) {
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const n = nx + ny * width;
        if (id[n] !== -1 || field[n] !== field[start]) continue;
        id[n] = count;
        queue.push(n);
      }
    }
    count++;
  }
  return { id, count };
}
