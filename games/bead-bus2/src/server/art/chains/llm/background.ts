// 背景花纹（B2-0016 §7）：模型只选底纹（色带、格子、波浪）与点缀（彩纸屑、星星、圆点）的种类、颜色与尺度，由程序按
// 种子确定地铺满整张网格——竞品的背景很忙、不是一整片单色，模型逐格写既费 token 又不稳。点缀件是 2–5 格的连通
// 小块（星星里夹单格闪点），彼此不相接（八邻留空）。随机只用 SplitMix64。纯函数、确定。
import { SplitMix64 } from "../../../../shared/random.ts";

/** 底纹：把整张背景分成色带或色块（竞品的背景不是一整片单色）。 */
export const GROUND_KINDS = ["plain", "stripes", "checks", "waves"] as const;
/** 点缀：撒在底纹上的小件。 */
export const SCATTER_KINDS = ["none", "confetti", "stars", "dots"] as const;
export type GroundKind = (typeof GROUND_KINDS)[number];
export type ScatterKind = (typeof SCATTER_KINDS)[number];

export interface BackgroundSpec {
  readonly ground: GroundKind;
  /** 底纹色（1–3 个调色板键，轮流）；plain 只用第一个。 */
  readonly ground_colors: readonly string[];
  /** 色带宽度或色块边长（格）。 */
  readonly ground_scale: number;
  readonly scatter: ScatterKind;
  /** 点缀色（1–4 个调色板键）。 */
  readonly scatter_colors: readonly string[];
  /** 点缀的间距（格）。 */
  readonly scatter_spacing: number;
}

/** 彩纸屑的件形（相对格坐标），都是 2–4 格的四连通小块。 */
const CONFETTI_PIECES: readonly (readonly (readonly [number, number])[])[] = [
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
    [1, 1],
  ],
  [
    [0, 0],
    [0, 1],
    [1, 1],
  ],
  [
    [0, 0],
    [1, 0],
    [2, 0],
  ],
];
/** 闪点：单格（星星里与十字星交替，像素画星空的常见画法）。 */
const TWINKLE: readonly (readonly [number, number])[] = [[0, 0]];
/** 星星：十字五格。 */
const STAR: readonly (readonly [number, number])[] = [
  [0, -1],
  [-1, 0],
  [0, 0],
  [1, 0],
  [0, 1],
];
const DOT: readonly (readonly [number, number])[] = [
  [0, 0],
  [1, 0],
  [0, 1],
  [1, 1],
];

/** 放一件：件的格与它们的八邻都没有别的件、且都在画布内才放（件不相接、不出界）；颜色取与件下底纹不同的点缀色。 */
function place(
  cells: string[],
  taken: Uint8Array,
  width: number,
  height: number,
  ox: number,
  oy: number,
  piece: readonly (readonly [number, number])[],
  colors: readonly string[],
  pick: number,
): void {
  for (const [dx, dy] of piece) {
    const x = ox + dx;
    const y = oy + dy;
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    for (let ny = y - 1; ny <= y + 1; ny++)
      for (let nx = x - 1; nx <= x + 1; nx++)
        if (nx >= 0 && nx < width && ny >= 0 && ny < height && taken[ny * width + nx] === 1) return;
  }
  const under = new Set(piece.map(([dx, dy]) => cells[(oy + dy) * width + ox + dx]));
  const usable = colors.filter((c) => !under.has(c));
  if (usable.length === 0) return;
  const color = usable[pick % usable.length] as string;
  for (const [dx, dy] of piece) {
    cells[(oy + dy) * width + ox + dx] = color;
    taken[(oy + dy) * width + ox + dx] = 1;
  }
}

/** 抖动网格：每个 `step` 见方的格里放一件，位置在格内随机（奇数行错开半格），放不下就跳过。 */
function scatter(
  cells: string[],
  spec: BackgroundSpec,
  width: number,
  height: number,
  rng: SplitMix64,
  step: number,
  pieceOf: (rng: SplitMix64) => readonly (readonly [number, number])[],
) {
  const taken = new Uint8Array(width * height);
  let row = 0;
  for (let y0 = 0; y0 < height; y0 += step, row++)
    for (let x0 = row % 2 === 1 ? -Math.floor(step / 2) : 0; x0 < width; x0 += step) {
      const x = x0 + rng.below(step);
      const y = y0 + rng.below(step);
      const pick = rng.below(spec.scatter_colors.length);
      place(cells, taken, width, height, x, y, pieceOf(rng), spec.scatter_colors, pick);
    }
}

/** 底纹第 (x, y) 格是第几个底纹色。波浪：水平色带按正弦起伏（振幅约半条带宽，周期约 3 条带宽）。 */
function groundIndex(kind: GroundKind, x: number, y: number, scale: number): number {
  switch (kind) {
    case "plain":
      return 0;
    case "stripes":
      // 斜条纹按 2×2 台阶走（像素画的「干净斜线」），1 格台阶的锯齿在格子里太碎。
      return Math.floor((2 * Math.floor(x / 2) + 2 * Math.floor(y / 2)) / scale);
    case "checks":
      return Math.floor(x / scale) + Math.floor(y / scale);
    case "waves":
      return Math.floor((y + Math.round((scale / 2) * Math.sin((2 * Math.PI * x) / (3 * scale)))) / scale) + 1;
  }
}

/** 铺满 W×H 的背景（长 W×H 的调色板键数组）：先铺底纹，再撒点缀。颜色列表为空是调用方的错误。 */
export function renderBackground(spec: BackgroundSpec, width: number, height: number, seed: bigint): string[] {
  if (spec.ground_colors.length === 0) throw new RangeError("background needs at least one ground color");
  if (spec.scatter !== "none" && spec.scatter_colors.length === 0)
    throw new RangeError("scatter needs at least one color");
  const scale = Math.max(2, Math.round(spec.ground_scale));
  const n = spec.ground_colors.length;
  const cells = new Array<string>(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      cells[y * width + x] = spec.ground_colors[((groundIndex(spec.ground, x, y, scale) % n) + n) % n] as string;
  const rng = new SplitMix64(seed);
  const spacing = Math.max(2, Math.round(spec.scatter_spacing));
  switch (spec.scatter) {
    case "none":
      break;
    case "confetti":
      scatter(
        cells,
        spec,
        width,
        height,
        rng,
        spacing + 1,
        (r) => CONFETTI_PIECES[r.below(CONFETTI_PIECES.length)] as never,
      );
      break;
    case "stars":
      scatter(cells, spec, width, height, rng, spacing + 2, (r) => (r.below(2) === 0 ? STAR : TWINKLE));
      break;
    case "dots":
      scatter(cells, spec, width, height, rng, spacing + 2, () => DOT);
      break;
  }
  return cells;
}
