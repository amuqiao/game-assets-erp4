// 忙碌的程序背景（竞品风格：底纹上再撒彩纸屑、星点、圆点）。两层：
// - 底纹（field）：两三色平铺，把底色切成小块——棋盘、格纹、菱格、砖纹、错位条纹；不让底色连成一整片大色块。
// - 点缀（sprinkle）：泊松盘采样摆的小件（彩纸屑、星、圆点），都是 2 格以上的成形块，不往平坦区撒单点。
import type { SplitMix64 } from "../../../../shared/random.ts";
import { between, type Canvas, pickOne, poissonDisk } from "./common.ts";

export const FIELDS = ["checker", "gingham", "argyle", "bricks", "stripes"] as const;
export type Field = (typeof FIELDS)[number];
export const SPRINKLES = ["confetti", "stars", "dots"] as const;
export type Sprinkle = (typeof SPRINKLES)[number];

type Shape = readonly (readonly [number, number])[];

/** 彩纸屑碎片：横竖条、方块、L 形。 */
const CONFETTI: readonly Shape[] = [
  [
    [0, 0],
    [1, 0],
  ],
  [
    [0, 0],
    [0, 1],
  ],
  [
    [0, 0],
    [1, 0],
    [2, 0],
  ],
  [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
  ],
  [
    [0, 0],
    [1, 0],
    [1, 1],
  ],
  [
    [0, 0],
    [0, 1],
    [1, 1],
  ],
];

/** 星：十字小星（5 格）与四角星（9 格）。 */
const STARS: readonly Shape[] = [
  [
    [0, -1],
    [-1, 0],
    [0, 0],
    [1, 0],
    [0, 1],
  ],
  [
    [0, -2],
    [0, -1],
    [-2, 0],
    [-1, 0],
    [0, 0],
    [1, 0],
    [2, 0],
    [0, 1],
    [0, 2],
  ],
];

/** 圆点：2×2 方点与 12 格圆点。 */
const DOTS: readonly Shape[] = [
  CONFETTI[3] as Shape,
  [
    [0, -1],
    [1, -1],
    [-1, 0],
    [0, 0],
    [1, 0],
    [2, 0],
    [-1, 1],
    [0, 1],
    [1, 1],
    [2, 1],
    [0, 2],
    [1, 2],
  ],
];

const stamp = (canvas: Canvas, shape: Shape, x: number, y: number, key: string) => {
  for (const [dx, dy] of shape) canvas.set(x + dx, y + dy, key);
};

/**
 * 底纹：`colors`（2–3 色）平铺；`cell` 是单元边长（格）。三色时棋盘按 (i + 2j) mod 3 排，单元角上三色相会；格纹的经纬
 * 交叉格用第三色，经纬线因此断成小段；菱格的边是一格宽的斜线（第三色），菱块不在角上相连。
 */
function paintField(canvas: Canvas, field: Field, colors: readonly string[], cell: number, rng: SplitMix64) {
  const { width, height } = canvas;
  const [c0, c1, c2 = c1] = colors as [string, string, string?];
  const tri = colors.length >= 3;
  const ox = rng.below(cell * 3);
  const oy = rng.below(cell * 3);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const X = x + ox;
      const Y = y + oy;
      let key = c0;
      switch (field) {
        case "checker": {
          const i = Math.floor(X / cell);
          const j = Math.floor(Y / cell);
          const k = tri ? (i + 2 * j) % 3 : (i + j) % 2;
          key = [c0, c1, c2][k] as string;
          break;
        }
        case "gingham": {
          const band = Math.max(1, Math.floor(cell / 2));
          const vx = X % (cell + 1) < band;
          const vy = Y % (cell + 1) < band;
          key = vx && vy ? c2 : vx || vy ? c1 : c0;
          break;
        }
        case "argyle": {
          const span = cell + 2;
          const s = X + Y;
          const d = X - Y + 1000 * span;
          if (s % span === 0 || d % span === 0) key = c2;
          else key = (Math.floor(s / span) + Math.floor(d / span)) % 2 === 0 ? c0 : c1;
          break;
        }
        case "bricks": {
          const h = Math.max(2, cell - 1);
          const row = Math.floor(Y / h);
          const shift = row % 2 === 0 ? 0 : cell;
          if (Y % h === 0) key = c1;
          else if ((X + shift) % (cell * 2) === 0) key = c1;
          else key = tri && (Math.floor((X + shift) / (cell * 2)) + row) % 3 === 0 ? c2 : c0;
          break;
        }
        case "stripes": {
          // 三色斜条纹，每隔一段错开，同色条不连成长条。
          const t = Math.floor((X + Y) / cell);
          const seg = Math.floor((X - Y + 1000 * cell) / (cell * 4));
          key = [c0, c1, c2][(t + seg) % (tri ? 3 : 2)] as string;
          break;
        }
      }
      canvas.set(x, y, key);
    }
}

/** 在 `canvas` 上铺背景：底纹色 `field`（2–3 色），点缀色 `accents`，`density` 0–1 越大越密。 */
export function paintBackdrop(
  canvas: Canvas,
  field: Field,
  sprinkle: Sprinkle,
  colors: { readonly field: readonly string[]; readonly accents: readonly string[] },
  density: number,
  rng: SplitMix64,
) {
  const { width, height } = canvas;
  const cell = 4 + rng.below(4);
  paintField(canvas, field, colors.field, cell, rng);
  if (colors.accents.length === 0) return;
  const shapes = { confetti: CONFETTI, stars: STARS, dots: DOTS }[sprinkle];
  const radius = { confetti: 5.5, stars: 7, dots: 6.5 }[sprinkle] * (1.4 - 0.8 * density);
  const first: [number, number] = [between(rng, 0, width), between(rng, 0, height)];
  for (const [px, py] of poissonDisk(width, height, radius, rng, first))
    stamp(canvas, pickOne(rng, shapes), Math.floor(px), Math.floor(py), pickOne(rng, colors.accents));
}
