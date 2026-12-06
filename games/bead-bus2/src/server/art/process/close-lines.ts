// 策略「补线」（R64）：1 格粗的描边切格时会断成虚线，断口变成孤点。只补真正断开的线（只匹配缺口模式，同 OpenCV
// `MORPH_HITMISS` 的思路，不做闭运算——闭运算会把相距 1 格的两条线、眼睛与高光一起填上）：
// - 缺口：一格的左右（或上下）两侧同色 c、属于两个不同的连通块（线确实断了；同一块绕过来的，如瞳孔里的高光，不算），
//   而且是孤立的一格——沿断口方向的两个邻格不是同样的缺口（两条平行线中间整行都符合，那是两条线，不是断口）；两侧
//   两块加起来比这一格所在的块小（线比它穿过的区域细；反过来是一条斜线把背景隔开，补了就把线切断了）；
// - 斜步：2×2 窗口里一条对角线两格同色 c、属于不同块、两个拐角格都不是 c 时，补一个拐角格让线 4 邻接连通（珠子按
//   4 邻接算孤点），补自身所在块小的那一格，一样大补上面那一格。两条对角线都符合（线压在背景上，背景也是斜着断开的）
//   时只接两块加起来小的那条（线），不接背景——接了背景就把线切断了。
// 都在原网格上判，一次完成；一格有两种颜色可补时取调色板序号小的。确定，没有变体。
import type { Grid } from "../image.ts";
import { labelRegions, paint, paletteIndex } from "./regions.ts";
import type { ProcessStrategy } from "./strategy.ts";

export const closeLines: ProcessStrategy = {
  key: "close_lines",
  version: 1,
  title: "补线",
  variable: false,
  focusable: false,
  apply(grid: Grid) {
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
    return { grid: paint(grid, changes), changed: changes.size, note: `补 ${changes.size} 格断线` };
  },
};
