// 颜色依赖（B2-0006 §3）：颜色 c 自剥泛洪停下后，本色剩余珠子所在的「口袋」（从剩余珠子出发、只走未到达的本色格与
// 空格）被哪些别色珠子围住：`blocker(c, d)` = 与口袋相邻的 d 色珠子数，得到有向边「c 要等 d 先剥」。
// 依赖环（c 等 d、d 也等 c）是陷阱与关键决策的主要来源；依赖深度（凝聚图上最长链的颜色数）粗略对应「要想几步」。
import type { Geometry } from "../core/rules/board.ts";
import { selfPeel } from "./occlusion.ts";

export interface DependencyEdge {
  /** 等待的颜色键。 */
  readonly from: string;
  /** 挡住它的颜色键。 */
  readonly to: string;
  /** 挡在口袋边上的 `to` 色珠子数。 */
  readonly beads: number;
}

export interface Dependencies {
  /** 依赖边，按 (from, to) 的字母序。 */
  readonly edges: readonly DependencyEdge[];
  /** 互相依赖的颜色对数。 */
  readonly cycles: number;
  /** 最长依赖链上的颜色数（无依赖为 0）。 */
  readonly depth: number;
}

export function colorDependencies(geometry: Geometry): Dependencies {
  const { cells, cellColor, neighbors, colorKeys } = geometry;
  const n = colorKeys.length;
  const weight: number[][] = colorKeys.map(() => colorKeys.map(() => 0));
  const pocket = new Uint8Array(cells);
  const counted = new Uint8Array(cells);
  const stack = new Int32Array(cells);
  for (let c = 0; c < n; c++) {
    const seen = selfPeel(geometry, c);
    pocket.fill(0);
    counted.fill(0);
    let top = 0;
    for (const cell of geometry.beadsByColor[c] as Int32Array)
      if (seen[cell] === 0) {
        pocket[cell] = 1;
        stack[top++] = cell;
      }
    while (top > 0) {
      const at = stack[--top] as number;
      for (let d = 0; d < 4; d++) {
        const next = neighbors[at * 4 + d] as number;
        if (next < 0 || pocket[next] === 1) continue;
        const color = cellColor[next] as number;
        if ((color === -1 || color === c) && seen[next] === 0) {
          pocket[next] = 1;
          stack[top++] = next;
        } else if (color !== -1 && color !== c && counted[next] === 0) {
          counted[next] = 1;
          const row = weight[c] as number[];
          row[color] = (row[color] as number) + 1;
        }
      }
    }
  }
  const edges: DependencyEdge[] = [];
  for (let a = 0; a < n; a++)
    for (let b = 0; b < n; b++) {
      const beads = (weight[a] as number[])[b] as number;
      if (beads > 0) edges.push({ from: colorKeys[a] as string, to: colorKeys[b] as string, beads });
    }
  const has = (a: number, b: number) => ((weight[a] as number[])[b] as number) > 0;
  let cycles = 0;
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) if (has(a, b) && has(b, a)) cycles++;
  return { edges, cycles, depth: longestChain(n, has) };
}

/** 依赖图按强连通分量凝聚后，最长路径上的颜色数（分量内的颜色都算上）。 */
function longestChain(n: number, has: (a: number, b: number) => boolean): number {
  if (n === 0) return 0;
  // 传递闭包（n ≤ 25）：同一分量 ⇔ 互相可达。
  const reach: boolean[][] = Array.from({ length: n }, (_, a) => Array.from({ length: n }, (_, b) => has(a, b)));
  for (let k = 0; k < n; k++)
    for (let a = 0; a < n; a++)
      if ((reach[a] as boolean[])[k])
        for (let b = 0; b < n; b++) if ((reach[k] as boolean[])[b]) (reach[a] as boolean[])[b] = true;
  const comp = Array.from({ length: n }, () => -1);
  const size: number[] = [];
  for (let a = 0; a < n; a++) {
    if ((comp[a] as number) >= 0) continue;
    const id = size.length;
    size.push(0);
    for (let b = 0; b < n; b++)
      if (b === a || ((reach[a] as boolean[])[b] && (reach[b] as boolean[])[a])) {
        comp[b] = id;
        size[id] = (size[id] as number) + 1;
      }
  }
  const m = size.length;
  const memo = Array.from({ length: m }, () => -1);
  const edgesOut = (x: number): number[] => {
    const out = new Set<number>();
    for (let a = 0; a < n; a++)
      if (comp[a] === x) for (let b = 0; b < n; b++) if (has(a, b) && comp[b] !== x) out.add(comp[b] as number);
    return [...out];
  };
  const best = (x: number): number => {
    if ((memo[x] as number) >= 0) return memo[x] as number;
    let tail = 0;
    for (const y of edgesOut(x)) tail = Math.max(tail, best(y));
    memo[x] = (size[x] as number) + tail;
    return memo[x] as number;
  };
  let depth = 0;
  for (let x = 0; x < m; x++) {
    const hasEdge = edgesOut(x).length > 0 || (size[x] as number) > 1;
    if (hasEdge) depth = Math.max(depth, best(x));
  }
  return depth;
}
