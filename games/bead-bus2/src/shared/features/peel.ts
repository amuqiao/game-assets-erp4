// 静态剥层（B2-0006 §1）：假设每种颜色都有足够的空车在等，逐层取走所有能走出的珠子。
//   k = 0；E = 空格
//   while 还有珠子：L[k] = { 珠子 b : 底行珠子，或与「经 E 连到底边的空格」相邻 }；E = E ∪ L[k]；k += 1
// 每颗珠子得层号；每层每色计数；每色最浅、中位、最深层与跨度。这是露出顺序的下界（真实对局只会更晚）。
import type { Geometry } from "../core/rules/board.ts";

export interface ColorLayers {
  readonly shallowest: number;
  readonly median: number;
  readonly deepest: number;
  /** 最深层 − 最浅层。 */
  readonly span: number;
}

export interface StaticPeel {
  /** 层数 K。 */
  readonly layers: number;
  /** 每格的层号（按格编号），空格为 -1。 */
  readonly cellLayer: Int32Array;
  /** 每层每色的珠子数：`perLayer[k][color]`。 */
  readonly perLayer: readonly (readonly number[])[];
  /** 每色（按颜色编号）的层号统计。 */
  readonly colors: readonly ColorLayers[];
}

export function staticPeel(geometry: Geometry): StaticPeel {
  const { cells, width, height, cellColor, neighbors, colorKeys } = geometry;
  const open = new Uint8Array(cells);
  for (let cell = 0; cell < cells; cell++) if ((cellColor[cell] as number) === -1) open[cell] = 1;
  const cellLayer = new Int32Array(cells).fill(-1);
  const reach = new Uint8Array(cells);
  const queue = new Int32Array(cells);
  const perLayer: number[][] = [];
  let left = geometry.beads;
  let k = 0;
  while (left > 0) {
    reach.fill(0);
    let tail = 0;
    for (let cell = (height - 1) * width; cell < cells; cell++)
      if (open[cell] === 1) {
        reach[cell] = 1;
        queue[tail++] = cell;
      }
    for (let head = 0; head < tail; head++) {
      const at = queue[head] as number;
      for (let d = 0; d < 4; d++) {
        const n = neighbors[at * 4 + d] as number;
        if (n < 0 || reach[n] === 1 || open[n] === 0) continue;
        reach[n] = 1;
        queue[tail++] = n;
      }
    }
    const counts = colorKeys.map(() => 0);
    const layer: number[] = [];
    for (let cell = 0; cell < cells; cell++) {
      if (open[cell] === 1 || (cellColor[cell] as number) === -1) continue;
      let out = (geometry.cellRow[cell] as number) === height - 1;
      for (let d = 0; d < 4 && !out; d++) {
        const n = neighbors[cell * 4 + d] as number;
        if (n >= 0 && reach[n] === 1) out = true;
      }
      if (out) layer.push(cell);
    }
    if (layer.length === 0) throw new Error("staticPeel: beads remain but none can leave (geometry is inconsistent)");
    for (const cell of layer) {
      cellLayer[cell] = k;
      open[cell] = 1;
      const c = cellColor[cell] as number;
      counts[c] = (counts[c] as number) + 1;
    }
    left -= layer.length;
    perLayer.push(counts);
    k++;
  }
  const colors = geometry.beadsByColor.map((list): ColorLayers => {
    const layers = Array.from(list, (cell) => cellLayer[cell] as number).sort((a, b) => a - b);
    const shallowest = layers[0] as number;
    const deepest = layers[layers.length - 1] as number;
    return { shallowest, median: layers[(layers.length - 1) >> 1] as number, deepest, span: deepest - shallowest };
  });
  return { layers: k, cellLayer, perLayer, colors };
}
