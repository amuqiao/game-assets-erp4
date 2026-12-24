// 17×18 的原格头像。每种动物按整数格画脸、耳和五官，透明边界直接留下，不从大场景缩图。
import { EMPTY_CELL } from "../../../../shared/core/palette.ts";
import { SplitMix64 } from "../../../../shared/core/random.ts";

const SPECIES = [
  { title: "棕熊", colors: ["a", "u", "r", "f", "T", "m"] },
  { title: "小兔", colors: ["a", "f", "T", "w", "l", "L"] },
  { title: "小猫", colors: ["a", "v", "f", "w", "T", "m"] },
  { title: "青蛙", colors: ["a", "B", "f", "w", "l", "A"] },
  { title: "企鹅", colors: ["a", "I", "f", "w", "T", "K"] },
  { title: "小狐狸", colors: ["a", "p", "w", "f", "T", "m"] },
] as const;

export function generatePortrait(colors: number, scale: number, seed: bigint) {
  if (!Number.isInteger(colors) || colors < 2 || colors > 6)
    throw new RangeError("tutorial chibi colour budget must be an integer in 2..6");
  const rng = new SplitMix64(seed);
  const kind = rng.below(SPECIES.length);
  const species = SPECIES[kind] as (typeof SPECIES)[number];
  const [outline, main] = species.colors;
  const pale = colors >= 3 ? species.colors[2] : main;
  const light = colors >= 4 ? "f" : pale;
  const accent = colors >= 4 ? species.colors[3] : pale;
  const cheek = colors >= 5 ? species.colors[4] : main;
  const shade = colors >= 6 ? species.colors[5] : main;
  const width = 17;
  const height = 18;
  const rows: string[][] = Array.from({ length: height }, () => Array<string>(width).fill(EMPTY_CELL));
  const paint = (x: number, y: number, color: string) => {
    if (x > 0 && x < width - 1 && y > 0 && y < height - 1) (rows[y] as string[])[x] = color;
  };
  const ellipse = (cx: number, cy: number, rx: number, ry: number, color: string) => {
    for (let y = Math.ceil(cy - ry); y <= Math.floor(cy + ry); y++)
      for (let x = Math.ceil(cx - rx); x <= Math.floor(cx + rx); x++)
        if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1) paint(x, y, color);
  };
  // 头宽只取整数档，最窄仍给两眼和口鼻各留一格，耳形与脸型决定物种。
  const rx = scale < 1 ? 6 : 7;
  if (kind === 0) {
    ellipse(4, 5, 3, 3, main);
    ellipse(12, 5, 3, 3, main);
  } else if (kind === 1) {
    ellipse(5, 4, 2, 3, main);
    ellipse(11, 4, 2, 3, main);
  } else if (kind === 2 || kind === 5) {
    for (const cx of [4, 12])
      for (let y = 2; y <= 7; y++)
        for (let x = cx - Math.floor((y - 2) / 2); x <= cx + Math.floor((y - 2) / 2); x++) paint(x, y, main);
  } else if (kind === 3) {
    ellipse(5, 6, 3, 3, main);
    ellipse(11, 6, 3, 3, main);
  }
  ellipse(8, 10, rx, kind === 4 ? 6 : 5, main);
  // 轮廓在已画主体内沿生成，保持透明区连通且头像不贴边。
  const body = rows.map((row) => [...row]);
  for (let y = 1; y < height - 1; y++)
    for (let x = 1; x < width - 1; x++) {
      if (body[y]?.[x] === EMPTY_CELL) continue;
      if (
        [
          [x - 1, y],
          [x + 1, y],
          [x, y - 1],
          [x, y + 1],
        ].some(([a, b]) => body[b as number]?.[a as number] === EMPTY_CELL)
      )
        paint(x, y, outline);
    }
  if (colors >= 6) {
    for (let y = 12; y <= 14; y++)
      for (let x = 2; x <= 14; x++) if (rows[y]?.[x] === main && body[y + 1]?.[x] === EMPTY_CELL) paint(x, y, shade);
    paint(7, 14, shade);
    paint(9, 14, shade);
  }
  if (kind === 4) {
    ellipse(6, 10, 2, 3, pale);
    ellipse(10, 10, 2, 3, pale);
    ellipse(8, 12, 3, 2, pale);
  } else {
    ellipse(8, 12, kind === 5 ? 4 : 3, 2, pale);
  }
  if (kind === 1) {
    for (const x of [5, 11]) for (const y of [3, 4, 5]) paint(x, y, pale);
  } else if (kind === 0 || kind === 2 || kind === 5) {
    for (const x of [4, 12]) paint(x, kind === 0 ? 5 : 4, pale);
  }
  const eyeY = kind === 3 ? 7 : 9;
  const eyeXs = kind === 4 ? [6, 10] : [5, 11];
  for (const x of eyeXs) {
    paint(x, eyeY, outline);
    paint(x, eyeY + 1, outline);
    if (colors >= 4 && main !== light) paint(x, eyeY, light);
  }
  for (const x of [3, 4, 12, 13]) if (rows[11]?.[x] !== EMPTY_CELL && rows[11]?.[x] !== outline) paint(x, 11, cheek);
  paint(8, 11, kind === 4 ? accent : outline);
  paint(8, 13, outline);
  paint(7, 12, outline);
  paint(9, 12, outline);
  const grid = { width, height, rows: rows.map((row) => row.join("")) };
  return { grid, colors: new Set(grid.rows.join("").replaceAll(EMPTY_CELL, "")).size, title: `${species.title}头像` };
}
