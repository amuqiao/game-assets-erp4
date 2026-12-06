// 工序「线稿」（B2-0005 §4.3，R67）：用一种深色给主体描外轮廓、给主体里的部件描内线，让部件各自成闭合的格——轮廓色
// 成为锁、它的车成为钥匙（B2-0006 §8.10）。竞品的锁正是这种线稿式隔间。
//   线色     明度 L* ≤ `LINE.dark`、占全部珠子 ≥ `LINE.share`、不是前排色的颜色里，与别的颜色相接最多的一色（画里真在
//            当线用的深色）；没有就不画（浅色、透明感的画不硬加黑线）。
//   背景     `isBackground` 的块，加上碰到底行的前排色块（地面）；前排色与开局区沿用画面锁的口径（`frontColors`）。
//   主体     其余珠子的 4 连通块里珠数 ≥ `LINE.subject` × 单车座位上限的块。
//   外轮廓   主体里非线色的格，4 邻是背景珠子的把那颗背景珠子涂成线色，4 邻是空格的把这格自己涂成线色（画框本身挡路）。
//   内描边   主体里两个不同色、不同色系（`sameFamily` 角差 `LINE.family`）、都 ≥ `LINE.part` 格的块相接处，在较大块
//            一侧涂线色（明暗、地面这类同一物体的深浅不描）。
//   不画     开局区（开局就取走，画了不成锁，只增加改动）；任一种颜色不被涂到少于「原有格数与一车座位上限的较小者」。
// 成熟做法：外轮廓即像素画的形态学描边（selout 一类，二值膨胀减原形）；考察过按 s-t 最小割找最省的封口，线稿式隔间
// 要的是每个部件都闭合，不是一刀割开，最小割不对题。确定、不用随机数，不认落点（整画一起描才闭合）。
import { frontColors, openRows } from "../../../shared/features/lock.ts";
import { EMPTY_CELL } from "../../../shared/palette.ts";
import { Geometry } from "../../../shared/rules/board.ts";
import { isBackground, labelRegions, lightness, paint, sameFamily, usedColors } from "./regions.ts";
import type { Step, StepInput } from "./step.ts";

export const LINE = {
  /** 线色的明度上限（L*）。 */
  dark: 40,
  /** 线色至少占全部珠子的比例。 */
  share: 0.02,
  /** 主体块至少是单车座位上限的几倍。 */
  subject: 2,
  /** 内描边两侧的块至少几格。 */
  part: 8,
  /** 同色系的色相角差上限（度）：同色系之间不描内线。 */
  family: 35,
} as const;

const STEPS = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
] as const;

export const lineArt: Step = {
  key: "line_art",
  version: 1,
  title: "线稿",
  variable: false,
  focusable: false,
  apply({ grid, size }: StepInput) {
    const { width, height } = grid;
    const cells = grid.rows.join("");
    const geometry = new Geometry(width, height, grid.rows);
    const front = new Set([...frontColors(geometry)].map((c) => geometry.colorKeys[c] as string));
    const counts = new Map<string, number>();
    for (const c of cells) if (c !== EMPTY_CELL) counts.set(c, (counts.get(c) ?? 0) + 1);
    const beads = geometry.beadCell.length;
    const touch = new Map<string, number>();
    for (let p = 0; p < cells.length; p++) {
      const c = cells[p] as string;
      if (c === EMPTY_CELL) continue;
      const [x, y] = [p % width, Math.floor(p / width)];
      for (const q of [x + 1 < width ? p + 1 : -1, y + 1 < height ? p + width : -1]) {
        const d = q < 0 ? EMPTY_CELL : (cells[q] as string);
        if (d === EMPTY_CELL || d === c) continue;
        touch.set(c, (touch.get(c) ?? 0) + 1);
        touch.set(d, (touch.get(d) ?? 0) + 1);
      }
    }
    const line = usedColors(grid)
      .filter((c) => lightness(c) <= LINE.dark && (counts.get(c) ?? 0) / beads >= LINE.share && !front.has(c))
      .sort((a, b) => (touch.get(b) ?? 0) - (touch.get(a) ?? 0))[0];
    if (line === undefined) return { grid, changed: 0, note: "没有可当线的深色" };

    const regions = labelRegions(grid);
    const back = new Uint8Array(cells.length);
    const bottom = (height - 1) * width;
    for (const b of regions.blocks)
      if (isBackground(b, grid) || (front.has(b.color) && b.cells.some((p) => p >= bottom)))
        for (const p of b.cells) back[p] = 1;
    // 主体：非背景珠子的 4 连通块。
    const subject = new Int32Array(cells.length).fill(-1);
    const sizes: number[] = [];
    for (let s = 0; s < cells.length; s++) {
      if (cells[s] === EMPTY_CELL || back[s] === 1 || (subject[s] as number) >= 0) continue;
      const id = sizes.length;
      let n = 0;
      const stack = [s];
      subject[s] = id;
      while (stack.length > 0) {
        const p = stack.pop() as number;
        n++;
        for (const q of around(p, width, height)) {
          if ((subject[q] as number) >= 0 || back[q] === 1 || cells[q] === EMPTY_CELL) continue;
          subject[q] = id;
          stack.push(q);
        }
      }
      sizes.push(n);
    }
    const isSubject = (p: number) =>
      (subject[p] as number) >= 0 && (sizes[subject[p] as number] as number) >= LINE.subject * size.smax;

    const open = (height - openRows(height)) * width;
    const left = new Map(counts);
    const changes = new Map<number, string>();
    const take = (p: number) => {
      const c = cells[p] as string;
      if (p >= open || c === line || changes.has(p)) return;
      const n = left.get(c) as number;
      if (n - 1 < Math.min(counts.get(c) as number, size.smax)) return;
      left.set(c, n - 1);
      changes.set(p, line);
    };
    for (let p = 0; p < open; p++) {
      if (!isSubject(p) || cells[p] === line) continue;
      const own = regions.blocks[regions.ids[p] as number] as { size: number };
      for (const q of around(p, width, height)) {
        const d = cells[q] as string;
        // 外轮廓（画框本身就挡路，不描）。
        if (d === EMPTY_CELL) take(p);
        else if (back[q] === 1) take(q);
        else if (
          d !== line &&
          d !== cells[p] &&
          !sameFamily(cells[p] as string, d, LINE.family) &&
          own.size >= LINE.part
        ) {
          // 内描边：较大块一侧（一样大取格号大的一侧）。
          const other = (regions.blocks[regions.ids[q] as number] as { size: number }).size;
          if (other >= LINE.part && (own.size > other || (own.size === other && p > q))) take(p);
        }
      }
    }
    return { grid: paint(grid, changes), changed: changes.size, note: `线色 ${line}，描 ${changes.size} 格` };
  },
};

/** 一格在画内的 4 邻。 */
function around(p: number, width: number, height: number): number[] {
  const [x, y] = [p % width, Math.floor(p / width)];
  const out: number[] = [];
  for (const [dx, dy] of STEPS) {
    const [nx, ny] = [x + dx, y + dy];
    if (nx >= 0 && ny >= 0 && nx < width && ny < height) out.push(ny * width + nx);
  }
  return out;
}
