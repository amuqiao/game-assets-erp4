// 补线 / 封口（B2-0016「已删除链路与算法目录」；依据：轮廓差一两格没封口时锁失效，补上断口即成锁）：只补孤立断口——同色、属于不同块、夹着的
// 一格所在块比两段线加起来大（平行线之间的那行、瞳孔里的高光不算断口）；斜步补一个拐角让线 4 连通；空格不画。纯函数、
// 确定，毫秒级；做法同线稿上色补断口（trapped-ball、LazyBrush）。对现行 OpenAI 出图实测变差（成对的同色碎块多是花纹），只作工具，不接进出画链路。
import type { Grid } from "./image.ts";
import { labelRegions, paint, paletteIndex } from "./regions.ts";

/** 补线结果：新网格与改了几格。 */
export interface ClosedLines {
  readonly grid: Grid;
  readonly changed: number;
}

export function closeLines(grid: Grid): ClosedLines {
  const { width, height } = grid;
  const cells = grid.rows.join("");
  const regions = labelRegions(grid);
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height;
  const id = (x: number, y: number) => (inside(x, y) ? (regions.ids[y * width + x] as number) : -1);
  const color = (x: number, y: number) => (inside(x, y) ? (cells[y * width + x] as string) : null);
  const blockSize = (x: number, y: number) => regions.blocks[id(x, y)]?.size ?? 0;
  /** a、b 两格同色、属于不同的块时返回颜色。 */
  const broken = (ax: number, ay: number, bx: number, by: number): string | null => {
    const [ia, ib] = [id(ax, ay), id(bx, by)];
    if (ia < 0 || ib < 0 || ia === ib) return null;
    return color(ax, ay) === color(bx, by) ? color(ax, ay) : null;
  };
  /** (x, y) 夹在 a、b 之间的缺口：同色不同块，且两块加起来比 (x, y) 所在的块小。 */
  const gap = (x: number, y: number, ax: number, ay: number, bx: number, by: number) => {
    if (!inside(x, y)) return null;
    const c = broken(ax, ay, bx, by);
    return c !== null && blockSize(ax, ay) + blockSize(bx, by) < blockSize(x, y) ? c : null;
  };
  /** (x, y) 是横向缺口（左右）时的颜色。 */
  const across = (x: number, y: number) => gap(x, y, x - 1, y, x + 1, y);
  /** (x, y) 是纵向缺口（上下）时的颜色。 */
  const along = (x: number, y: number) => gap(x, y, x, y - 1, x, y + 1);

  const changes = new Map<number, string>();
  const propose = (x: number, y: number, c: string) => {
    const p = y * width + x;
    if (cells[p] === c || cells[p] === ".") return;
    const prev = changes.get(p);
    if (prev === undefined || paletteIndex(c) < paletteIndex(prev)) changes.set(p, c);
  };
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      // 横线上的缺口：上下两格不能也是同色的横向缺口。
      const h = across(x, y);
      if (h !== null && across(x, y - 1) !== h && across(x, y + 1) !== h) propose(x, y, h);
      // 竖线上的缺口：左右两格不能也是同色的纵向缺口。
      const v = along(x, y);
      if (v !== null && along(x - 1, y) !== v && along(x + 1, y) !== v) propose(x, y, v);
      // 斜步：窗口 (x, y)–(x+1, y+1)。
      if (x + 1 >= width || y + 1 >= height) continue;
      const corners = [
        [x, y, x + 1, y + 1, x + 1, y, x, y + 1],
        [x + 1, y, x, y + 1, x, y, x + 1, y + 1],
      ] as const;
      const bridges = corners.flatMap(([ax, ay, bx, by, cx, cy, dx, dy]) => {
        const c = broken(ax, ay, bx, by);
        if (c === null || color(cx, cy) === c || color(dx, dy) === c) return [];
        return [{ c, weight: blockSize(ax, ay) + blockSize(bx, by), fill: [cx, cy, dx, dy] as const }];
      });
      const bridge = bridges.reduce<(typeof bridges)[number] | null>(
        (best, b) => (best === null || b.weight < best.weight ? b : best),
        null,
      );
      if (bridge !== null) {
        const [cx, cy, dx, dy] = bridge.fill;
        if (blockSize(dx, dy) < blockSize(cx, cy)) propose(dx, dy, bridge.c);
        else propose(cx, cy, bridge.c);
      }
    }
  return { grid: paint(grid, changes), changed: changes.size };
}
