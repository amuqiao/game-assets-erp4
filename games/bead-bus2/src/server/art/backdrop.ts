// 补纹路（B2-0005 §4.3，R63）：铺满画的模型只画前景，切格后的空格由程序补几何纹路，按画面规格在候选里挑。
// 规则：前景格锁定（只写原为空格的格）；纹路相位以画布为准；种子由前景网格推出（同样的前景得到同样的纹路，`art_select`
// 凭证据重跑可复现）；挑选按「命中 → 损失小 → 观感分小 → 序号小」。纯函数、确定。
import { EMPTY_CELL, PALETTE } from "../../shared/palette.ts";
import { stream, streamSeed } from "../../shared/spec/streams.ts";
import { PALETTE_LAB, paletteDistance } from "./color.ts";
import type { Grid } from "./image.ts";
import { assessPicture, type PictureAssessment } from "./picture/index.ts";
import type { ArtSize } from "./sizes.ts";

/** 纹路库与规则的版本：改排布、取色、收边角或挑选任一处即 +1，记进画作属性 `backdrop_version`。 */
export const BACKDROP_VERSION = 1;
/** 纹路候选数。 */
export const BACKDROP_CANDIDATES = 64;
/** 纹路色与每个前景色的最小色差（CIEDE2000）：出关再合并颜色时，纹路色不会先于前景色被合并进主体。 */
export const BACKDROP_RIM_DELTA = 20;
/** 被前景围住、格数少于它的空洞取周围最多的前景色（当作主体的一部分），其余空格补纹路。 */
export const BACKDROP_HOLE_MAX = 4;
/** 纹路至少几色、至多几色（至少几色与 `sizes.ts` 的提示词色数区间一致）。 */
export const BACKDROP_COLORS = { min: 2, max: 3 } as const;

export const BACKDROP_LAYOUTS = ["checker", "brick", "diamond", "tile", "stripes"] as const;
export type BackdropLayout = (typeof BACKDROP_LAYOUTS)[number];
export const BACKDROP_LAYOUT_TITLES: Readonly<Record<BackdropLayout, string>> = {
  checker: "方格",
  brick: "错砖",
  diamond: "菱形",
  tile: "方块嵌菱形",
  stripes: "斜条纹",
};

export interface BackdropParams {
  readonly layout: BackdropLayout;
  /** 块边长（格）。 */
  readonly block: number;
  /** 纹路色（调色板键），按填色序号。 */
  readonly colors: readonly string[];
  /** 行错位。 */
  readonly shift: number;
  readonly offset: readonly [number, number];
  readonly outline: boolean;
}

/** 量过的纹路候选（按量的先后）。 */
export interface BackdropCandidate {
  /** 候选序号（0 起）。 */
  readonly n: number;
  readonly params: BackdropParams;
  readonly hit: boolean;
  readonly loss: number;
  /** 观感分：越小越好（§4.3 第 6 条）。 */
  readonly look: number;
}

export interface Backdrop {
  readonly version: number;
  /** 补纹路后的网格。 */
  readonly grid: Grid;
  readonly chosen: number;
  readonly params: BackdropParams;
  readonly picture: PictureAssessment;
  /** 颜色数在区间内的候选数（其余不参与）。 */
  readonly valid: number;
  /** 量过的候选，按量的先后（观感分从小到大）；第一个命中即停，都不命中时量完全部。 */
  readonly tried: readonly BackdropCandidate[];
}

/** 纹路色序号：空格 (x, y)（已加偏移）取第几个纹路色。 */
export function backdropIndex(layout: BackdropLayout, x: number, y: number, b: number, k: number, shift: number) {
  const mod = (v: number) => ((v % k) + k) % k;
  switch (layout) {
    case "checker":
      return mod(Math.floor(x / b) + shift * Math.floor(y / b));
    case "brick": {
      const j = Math.floor(y / b);
      return mod(Math.floor((x + (j % 2) * Math.floor(b / 2)) / b) + shift * j);
    }
    case "diamond":
      return mod(Math.floor((x + y) / b) + shift * Math.floor((x - y) / b));
    case "tile": {
      const base = Math.floor(x / b) + shift * Math.floor(y / b);
      const mid = (b - 1) / 2;
      const inside = Math.abs((x % b) - mid) + Math.abs((y % b) - mid) <= mid - 0.5;
      return mod(inside ? base + 1 : base);
    }
    case "stripes":
      return mod(Math.floor((x + shift * y) / b));
  }
}

const keyIndex = new Map(PALETTE.map((c, i) => [c.key, i]));
const indexOf = (key: string) => keyIndex.get(key) as number;
const distance = (a: string, b: string) => paletteDistance(indexOf(a), indexOf(b));
/** CIELAB 明度 L*。 */
const lightness = (key: string) => (PALETTE_LAB[indexOf(key)] as readonly [number, number, number])[0];

/** 纹路的色数区间：[max(2, 下限 − 前景色数), min(3, 上限 − 前景色数)]；为空时没法补（颜色预算不够）。 */
export function backdropColorRange(foregroundColors: number, size: ArtSize): readonly [number, number] {
  return [
    Math.max(BACKDROP_COLORS.min, size.colors.min - foregroundColors),
    Math.min(BACKDROP_COLORS.max, size.colors.max - foregroundColors),
  ];
}

/** 纹路色候选：不在前景里、与每个前景色色差 ≥ `BACKDROP_RIM_DELTA` 的调色板键（调色板序）。 */
export function backdropPalette(grid: Grid): string[] {
  const used = [...new Set(grid.rows.join("").replaceAll(EMPTY_CELL, ""))];
  return PALETTE.map((c) => c.key).filter(
    (k) => !used.includes(k) && used.every((f) => distance(k, f) >= BACKDROP_RIM_DELTA),
  );
}

/** 种子：由前景网格推出。 */
export const backdropSeed = (grid: Grid): bigint =>
  streamSeed(0n, `art:backdrop:${grid.width}x${grid.height}:${grid.rows.join("")}`);

/** 第 n 个候选的参数。 */
export function backdropParams(seed: bigint, n: number, pool: readonly string[], k: number): BackdropParams {
  const rng = stream(seed, `cand:${n}`);
  const layout = BACKDROP_LAYOUTS[rng.below(BACKDROP_LAYOUTS.length)] as BackdropLayout;
  // 方块嵌菱形在块边长 3 时花纹只剩中心 1 格、会被收边角抹掉，所以从 4 起。
  const block = layout === "tile" ? 4 + rng.below(3) : 3 + rng.below(4);
  const shift = 1 + rng.below(2);
  const offset = [rng.below(6), rng.below(6)] as const;
  const outline = rng.below(2) === 1;
  const order = [...pool];
  for (let i = order.length - 1; i > 0; i--) {
    const j = rng.below(i + 1);
    [order[i], order[j]] = [order[j] as string, order[i] as string];
  }
  return { layout, block, colors: order.slice(0, k), shift, offset, outline };
}

/** 按参数补纹路（只写原为空格的格），含描边与收边角。 */
export function paintBackdrop(grid: Grid, params: BackdropParams): Grid {
  const { width, height, rows } = grid;
  const source = rows.join("");
  const empty = (i: number) => source[i] === EMPTY_CELL;
  const cells = source.split("");
  const darkest = [...new Set(source.replaceAll(EMPTY_CELL, ""))].sort(
    (a, b) => lightness(a) - lightness(b) || indexOf(a) - indexOf(b),
  )[0];
  const neighbors = (i: number) => {
    const x = i % width;
    const y = Math.floor(i / width);
    const out: number[] = [];
    if (x + 1 < width) out.push(i + 1);
    if (x > 0) out.push(i - 1);
    if (y + 1 < height) out.push(i + width);
    if (y > 0) out.push(i - width);
    return out;
  };
  // 小空洞：被前景围住（经空格连不到画布边）且少于 `BACKDROP_HOLE_MAX` 格的空格连通块，取周围最多的前景色。
  const hole = new Uint8Array(cells.length);
  const seen = new Uint8Array(cells.length);
  for (let s = 0; s < cells.length; s++) {
    if (!empty(s) || seen[s] === 1) continue;
    const comp = [s];
    seen[s] = 1;
    let open = false;
    for (let h = 0; h < comp.length; h++) {
      const i = comp[h] as number;
      const [x, y] = [i % width, Math.floor(i / width)];
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) open = true;
      for (const n of neighbors(i))
        if (empty(n) && seen[n] === 0) {
          seen[n] = 1;
          comp.push(n);
        }
    }
    if (open || comp.length >= BACKDROP_HOLE_MAX) continue;
    const count = new Map<string, number>();
    for (const i of comp)
      for (const n of neighbors(i))
        if (!empty(n)) count.set(source[n] as string, (count.get(source[n] as string) ?? 0) + 1);
    const fillWith = [...count].sort((a, b) => b[1] - a[1] || indexOf(a[0]) - indexOf(b[0]))[0]?.[0] as string;
    for (const i of comp) {
      hole[i] = 1;
      cells[i] = fillWith;
    }
  }
  const k = params.colors.length;
  for (let i = 0; i < cells.length; i++) {
    if (!empty(i) || hole[i] === 1) continue;
    if (params.outline && darkest !== undefined && neighbors(i).some((n) => !empty(n))) {
      cells[i] = darkest;
      continue;
    }
    const x = (i % width) + params.offset[0];
    const y = Math.floor(i / width) + params.offset[1];
    cells[i] = params.colors[backdropIndex(params.layout, x, y, params.block, k, params.shift)] as string;
  }
  // 收边角（众数滤波的一种）：原为空格、四邻都与自己不同色的格，改成它原为空格的邻居里最多的颜色（平局取调色板序号
  // 小的）；按行优先原地更新，两遍。
  for (let pass = 0; pass < 2; pass++)
    for (let i = 0; i < cells.length; i++) {
      if (!empty(i) || hole[i] === 1) continue;
      const ns = neighbors(i);
      if (ns.some((n) => cells[n] === cells[i])) continue;
      const count = new Map<string, number>();
      for (const n of ns) if (empty(n)) count.set(cells[n] as string, (count.get(cells[n] as string) ?? 0) + 1);
      const best = [...count].sort((a, b) => b[1] - a[1] || indexOf(a[0]) - indexOf(b[0]))[0];
      if (best !== undefined) cells[i] = best[0];
    }
  return {
    width,
    height,
    rows: Array.from({ length: height }, (_, y) => cells.slice(y * width, (y + 1) * width).join("")),
  };
}

/** 观感分（越小越好）：描边关加 100；纹路色两两平均色差 − 纹路色与轮廓色的最小色差。 */
function lookOf(params: BackdropParams, rim: readonly string[]): number {
  const cs = params.colors;
  let inner = 0;
  let pairs = 0;
  for (let i = 0; i < cs.length; i++)
    for (let j = i + 1; j < cs.length; j++) {
      inner += distance(cs[i] as string, cs[j] as string);
      pairs++;
    }
  const separation = Math.min(...cs.flatMap((c) => rim.map((r) => distance(c, r))));
  return Math.round(((params.outline ? 0 : 100) + inner / pairs - separation) * 100) / 100;
}

function rimColors(grid: Grid): string[] {
  const { width, height, rows } = grid;
  const at = (x: number, y: number) => (rows[y] as string)[x] as string;
  const rim = new Set<string>();
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const c = at(x, y);
      if (c === EMPTY_CELL) continue;
      for (const [nx, ny] of [
        [x + 1, y],
        [x - 1, y],
        [x, y + 1],
        [x, y - 1],
      ] as const)
        if (nx >= 0 && ny >= 0 && nx < width && ny < height && at(nx, ny) === EMPTY_CELL) rim.add(c);
    }
  return [...rim];
}

/**
 * 给前景网格补纹路并按画面规格挑。没有空格、颜色预算不够、纹路色不够或没有颜色数合格的候选时返回原因（不抛错，由
 * 调用方拒收）。`fidelity` 是前景的保真分（补纹路不改前景，候选之间相同）。
 */
export function fillBackdrop(
  grid: Grid,
  size: ArtSize,
  fidelity: number,
): { readonly backdrop: Backdrop } | { readonly problem: string } {
  const source = grid.rows.join("");
  if (!source.includes(EMPTY_CELL)) return { problem: "没有空格可补纹路：前景占满了画面" };
  const foregroundColors = new Set(source.replaceAll(EMPTY_CELL, "")).size;
  const [lo, hi] = backdropColorRange(foregroundColors, size);
  if (foregroundColors + BACKDROP_COLORS.min > size.colors.max)
    return {
      problem: `前景颜色太多：${foregroundColors} 色，补纹路至少 ${BACKDROP_COLORS.min} 色，${size.title} 至多 ${size.colors.max} 色`,
    };
  if (lo > hi)
    return {
      problem: `颜色不足：前景 ${foregroundColors} 色，补纹路至多 ${BACKDROP_COLORS.max} 色，${size.title} 至少 ${size.colors.min} 色；请重新出图（换种子或换题材）`,
    };
  const pool = backdropPalette(grid);
  if (pool.length < lo)
    return { problem: `纹路色不够：与前景轮廓分得开的调色板色只有 ${pool.length} 种，至少要 ${lo} 种` };
  const rim = rimColors(grid);
  const seed = backdropSeed(grid);
  // 挑选「命中 → 损失小 → 观感分小 → 序号小」：命中即损失为 0，所以按观感分（再按序号）从小到大逐个量，第一个命中
  // 就是答案；都不命中时量完全部，取损失最小的（同损失取先量到的）。结果与全部量完再比相同。
  const pending: { n: number; params: BackdropParams; grid: Grid; look: number }[] = [];
  for (let n = 0; n < BACKDROP_CANDIDATES; n++) {
    const k = lo + (n % (Math.min(hi, pool.length) - lo + 1));
    const params = backdropParams(seed, n, pool, k);
    const painted = paintBackdrop(grid, params);
    const total = new Set(painted.rows.join("")).size;
    // 窄条或收边角可能让某个纹路色整个消失，颜色数掉出区间的候选不参与挑选。
    if (total >= size.colors.min && total <= size.colors.max)
      pending.push({ n, params, grid: painted, look: lookOf(params, rim) });
  }
  if (pending.length === 0)
    return { problem: `补纹路的 ${BACKDROP_CANDIDATES} 个候选颜色数都不在 ${size.colors.min}–${size.colors.max} 色` };
  pending.sort((a, b) => a.look - b.look || a.n - b.n);
  const tried: BackdropCandidate[] = [];
  let best: { grid: Grid; picture: PictureAssessment; candidate: BackdropCandidate } | null = null;
  for (const c of pending) {
    const picture = assessPicture(c.grid, size, fidelity);
    const candidate: BackdropCandidate = {
      n: c.n,
      params: c.params,
      hit: picture.hit,
      loss: picture.loss,
      look: c.look,
    };
    tried.push(candidate);
    if (best === null || candidate.loss < best.candidate.loss) best = { grid: c.grid, picture, candidate };
    if (picture.hit) break;
  }
  const chosen = best as NonNullable<typeof best>;
  return {
    backdrop: {
      version: BACKDROP_VERSION,
      grid: chosen.grid,
      chosen: chosen.candidate.n,
      params: chosen.candidate.params,
      picture: chosen.picture,
      valid: pending.length,
      tried,
    },
  };
}

/** 纹路摘要（属性与报告用），如「斜条纹 · 块 5 · 2 色 · 描边」。 */
export const backdropSummary = (p: BackdropParams) =>
  `${BACKDROP_LAYOUT_TITLES[p.layout]} · 块 ${p.block} · ${p.colors.length} 色${p.outline ? " · 描边" : ""}`;
