// 像素画链路「花纹 + 图标」（B2-0016 §7）：背景是按壁纸群（wallpaper group）对称的平铺花纹——在一个单元里随机画基元，
// 再按所选对称群把单元的每格映到基本区域取值（p1 / p2 / pm / pmm / p4 / p4m，另有半错位排布），相邻单元两色互换，
// 底色因此不连成一整片；前景是手画的小像素图标（心、星、花、水果……），一个放大的主图标作主体，其余按泊松盘采样
// （Bridson）摆放，大小分层，每个图标沿外形补 1 珠闭合深色描边。纯程序、免费、确定。
import { choice, z } from "@erp4/sdk";
import { PALETTE } from "../../../../shared/palette.ts";
import { SplitMix64, splitMix64 } from "../../../../shared/random.ts";
import type { ArtSize } from "../../sizes.ts";
import { type ChainCandidate, type ChainInfo, chainParams, defineLeafChain } from "../kit.ts";
import {
  BODY_RAMPS,
  between,
  Canvas,
  chance,
  OUTLINE_KEYS,
  outerRing,
  pickOne,
  poissonDisk,
  type Ramp,
  shuffled,
} from "./common.ts";
import { ICONS, type IconTemplate, iconSpan } from "./icons.ts";

export const PATTERN_MOTIF: ChainInfo = {
  key: "art_pattern_motif",
  title: "花纹 + 图标",
  version: 1,
  source_kind: "procedural",
};

export const WALLPAPER_GROUPS = ["p1", "p2", "pm", "pmm", "p4", "p4m"] as const;
export type WallpaperGroup = (typeof WALLPAPER_GROUPS)[number];

export const PatternMotifParams = chainParams(
  {
    symmetry_group: choice({
      auto: "按种子抽",
      p1: "p1 平移",
      p2: "p2 二次旋转",
      pm: "pm 镜像",
      pmm: "pmm 双镜像",
      p4: "p4 四次旋转",
      p4m: "p4m 四次旋转加镜像",
    })
      .default("auto")
      .meta({ title: "对称群", description: "背景花纹单元的壁纸群；默认按种子抽" }),
    tile_size: z
      .int()
      .min(4)
      .max(12)
      .default(7)
      .meta({ title: "单元边长", description: "背景花纹单元的边长（格，4–12，默认 7）" }),
    palette_size: z
      .int()
      .min(6)
      .max(16)
      .default(11)
      .meta({ title: "调色板大小", description: "目标颜色数（6–16，默认 11），按尺寸的颜色区间收" }),
    hero_span: z.number().min(0.4).max(0.9).default(0.75).meta({
      title: "主图标比例",
      description: "主图标宽度占画宽的上限（0.4–0.9，默认 0.75）；按整数倍放大模板，取不超过它的最大倍数",
    }),
    motif_density: z
      .number()
      .min(0)
      .max(1)
      .default(0.6)
      .meta({ title: "图标密度", description: "小图标的摆放密度（0–1，默认 0.6）；越大泊松盘半径越小" }),
  },
  { candidates: { min: 1, max: 16, default: 6 }, count: 1 },
);
export type PatternMotifParams = z.output<typeof PatternMotifParams>;

/** 单元内一格 `(x, y)` 在所选对称群下的基本区域代表格。 */
export function representative(group: WallpaperGroup, t: number, x: number, y: number): [number, number] {
  const m = t - 1;
  const lexMin = (cands: readonly (readonly [number, number])[]) =>
    [...cands].sort((a, b) => a[1] - b[1] || a[0] - b[0])[0] as [number, number];
  switch (group) {
    case "p1":
      return [x, y];
    case "p2":
      return lexMin([
        [x, y],
        [m - x, m - y],
      ]);
    case "pm":
      return [Math.min(x, m - x), y];
    case "pmm":
      return [Math.min(x, m - x), Math.min(y, m - y)];
    case "p4":
      return lexMin([
        [x, y],
        [m - y, x],
        [m - x, m - y],
        [y, m - x],
      ]);
    case "p4m": {
      const a = Math.min(x, m - x);
      const b = Math.min(y, m - y);
      return [Math.min(a, b), Math.max(a, b)];
    }
  }
}

/**
 * 壁纸：单元 `t×t` 里随机画几笔基元（点、短线、斜线），按对称群取代表格得到对称单元。单元底色按 (i + 2j) mod k 轮换
 * `colors` 的前 k（2–3）色，单元角上多色相会、底色不连成一整片；基元的主笔用下一个底色，其余笔用点缀色（`colors`
 * 的其余色）。`halfDrop` 时奇数列单元下移半个单元。
 */
function paintWallpaper(canvas: Canvas, group: WallpaperGroup, t: number, colors: readonly string[], rng: SplitMix64) {
  const k = Math.min(3, colors.length);
  const accents = colors.slice(k);
  // 单元里每格的值：0 底、1 主笔、2 起点缀笔（对应 accents[v − 2]）。
  const raw = new Uint8Array(t * t);
  const strokes = 3 + rng.below(3);
  for (let n = 0; n < strokes; n++) {
    const x = rng.below(t);
    const y = rng.below(t);
    const v = n === 0 || accents.length === 0 || chance(rng, 0.25) ? 1 : 2 + rng.below(accents.length);
    // 基元方向：横线居多（竞品的局部模式里横向边多于竖向边），其次斜线、竖线。
    const kind = pickOne(rng, [0, 0, 0, 2, 2, 1] as const);
    const len = 2 + rng.below(Math.max(1, Math.floor(t / 2)));
    for (let i = 0; i < len; i++) {
      const [px, py] = kind === 0 ? [x + i, y] : kind === 1 ? [x, y + i] : [x + i, y + i];
      raw[(py % t) * t + (px % t)] = v;
    }
  }
  const unit = new Uint8Array(t * t);
  for (let y = 0; y < t; y++)
    for (let x = 0; x < t; x++) {
      const [rx, ry] = representative(group, t, x, y);
      unit[y * t + x] = raw[ry * t + rx] as number;
    }
  const halfDrop = chance(rng, 0.4);
  const ox = rng.below(t);
  const oy = rng.below(t);
  for (let y = 0; y < canvas.height; y++)
    for (let x = 0; x < canvas.width; x++) {
      const X = x + ox;
      const i = Math.floor(X / t);
      const Y = y + oy + (halfDrop && i % 2 === 1 ? Math.floor(t / 2) : 0);
      const j = Math.floor(Y / t);
      const v = unit[(Y % t) * t + (X % t)] as number;
      const tile = (i + 2 * j) % k;
      canvas.set(
        x,
        y,
        v === 0 ? (colors[tile] as string) : v === 1 ? (colors[(tile + 1) % k] as string) : (accents[v - 2] as string),
      );
    }
}

/** 模板字符 → 颜色键。 */
function iconKey(ch: string, main: Ramp, flatten: boolean): string | null {
  switch (ch) {
    case "1":
      return main.base;
    case "2":
      return main.lo;
    case "3":
      return flatten ? main.base : main.hi;
    case "4":
      return "B";
    case "5":
      return "A";
    case "6":
      return "f";
    case "7":
      return "a";
    case "8":
      return "x";
    default:
      return null;
  }
}

interface Placed {
  readonly template: IconTemplate;
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  readonly ramp: Ramp;
}

/** 把图标（含 1 珠描边）画到画布上。 */
function stampIcon(canvas: Canvas, icon: Placed, outline: string, flatten: boolean) {
  const { template, scale } = icon;
  const h = template.rows.length * scale;
  const w = Math.max(...template.rows.map((r) => r.length)) * scale;
  const pad = 1;
  const mw = w + 2 * pad;
  const mh = h + 2 * pad;
  const mask = new Uint8Array(mw * mh);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const ch = template.rows[Math.floor(y / scale)]?.[Math.floor(x / scale)] ?? ".";
      if (ch !== ".") mask[(y + pad) * mw + x + pad] = 1;
    }
  const ring = outerRing(mask, mw, mh);
  for (let y = 0; y < mh; y++)
    for (let x = 0; x < mw; x++) {
      const gx = icon.x - pad + x;
      const gy = icon.y - pad + y;
      if (ring[y * mw + x] === 1) canvas.set(gx, gy, outline);
      else if (mask[y * mw + x] === 1) {
        let ch = template.rows[Math.floor((y - pad) / scale)]?.[Math.floor((x - pad) / scale)] ?? ".";
        // 放大的图标补 1 珠轮廓光（rim light）：本色格贴着右下外缘取暗阶、贴着左上外缘取亮阶，放大后的大色块不再平涂。
        if (scale >= 2 && ch === "1") {
          const out = (dx: number, dy: number) => mask[(y + dy) * mw + x + dx] !== 1;
          if (out(1, 0) || out(0, 1)) ch = "2";
          else if (out(-1, 0) || out(0, -1)) ch = "3";
        }
        const key = iconKey(ch, icon.ramp, flatten);
        if (key !== null) canvas.set(gx, gy, key);
      }
    }
}

/** 图标外接框（含描边与 1 格留白），用于不重叠摆放。 */
const footprint = (t: IconTemplate, scale: number) => ({
  w: Math.max(...t.rows.map((r) => r.length)) * scale + 2,
  h: t.rows.length * scale + 2,
});

/** 一张候选：壁纸 → 小图标（泊松盘、不重叠、可被画边裁掉一部分）→ 主图标（放大、居中附近）。 */
export function patternMotif(p: PatternMotifParams, size: ArtSize, seed: bigint): ChainCandidate {
  const { width, height } = size;
  const rng = new SplitMix64(seed);
  const group: WallpaperGroup = p.symmetry_group === "auto" ? pickOne(rng, WALLPAPER_GROUPS) : p.symmetry_group;
  const outline = pickOne(rng, OUTLINE_KEYS);
  const target = Math.min(size.colors.max, Math.max(size.colors.min, p.palette_size));
  const [rampA, rampB] = shuffled(
    rng,
    BODY_RAMPS.filter((r) => r.base !== "f" && r.base !== "d"),
  ) as [Ramp, Ramp];

  // 主图标：模板里较大的几个，按整数倍放大到不超过 `hero_span` 的画宽。
  const heroTemplate = pickOne(
    rng,
    ICONS.filter((t) => iconSpan(t) >= 12),
  );
  const heroWidth = Math.max(...heroTemplate.rows.map((r) => r.length));
  const scale = Math.max(1, Math.floor((p.hero_span * width) / heroWidth));
  const hf = footprint(heroTemplate, scale);
  const hero: Placed = {
    template: heroTemplate,
    scale,
    ramp: rampA,
    x: Math.round((width - hf.w) / 2 + between(rng, -2, 2)) + 1,
    y: Math.round((height - hf.h) / 2 + between(rng, -4, 4)) + 1,
  };

  // 小图标：泊松盘采样的点作中心，按大小分层（中号用大模板、小号用迷你模板），与主图标和已摆的图标不重叠。
  const taken = new Uint8Array(width * height);
  // 占用框：图标原点 (x, y)、外接框（含描边）四周再留 1 格。
  const box = (x: number, y: number, f: { w: number; h: number }) => ({
    x0: x - 2,
    y0: y - 2,
    x1: x + f.w,
    y1: y + f.h,
  });
  const free = (b: ReturnType<typeof box>) => {
    for (let y = Math.max(0, b.y0); y < Math.min(height, b.y1); y++)
      for (let x = Math.max(0, b.x0); x < Math.min(width, b.x1); x++) if (taken[y * width + x] === 1) return false;
    return true;
  };
  const claim = (b: ReturnType<typeof box>) => {
    for (let y = Math.max(0, b.y0); y < Math.min(height, b.y1); y++)
      for (let x = Math.max(0, b.x0); x < Math.min(width, b.x1); x++) taken[y * width + x] = 1;
  };
  claim(box(hero.x, hero.y, hf));
  const small: Placed[] = [];
  const radius = 12 - 6 * p.motif_density;
  const points = poissonDisk(width, height, radius, rng, [between(rng, 0, width), between(rng, 0, height)]);
  for (const [px, py] of points) {
    const tiny = chance(rng, 0.5);
    const pool = ICONS.filter((t) => (tiny ? iconSpan(t) <= 7 : iconSpan(t) > 7 && iconSpan(t) < 12));
    const template = pickOne(rng, pool);
    const f = footprint(template, 1);
    const x = Math.round(px - f.w / 2) + 1;
    const y = Math.round(py - f.h / 2) + 1;
    if (!free(box(x, y, f))) continue;
    claim(box(x, y, f));
    small.push({ template, x, y, scale: 1, ramp: chance(rng, 0.5) ? rampA : rampB });
  }

  // 颜色：图标先定（主材质两组 + 模板里的固定色 + 描边），壁纸用剩下的；超出尺寸上限就先并主材质、再去亮阶。
  const render = (level: number) => {
    const icons = level >= 1 ? [...small.map((s) => ({ ...s, ramp: rampA })), hero] : [...small, hero];
    const layer = new Canvas(width, height, ".");
    for (const icon of icons) stampIcon(layer, icon, outline, level >= 2);
    return layer;
  };
  let layer = render(0);
  const iconColors = (l: Canvas) => new Set(l.cells.filter((k) => k !== "."));
  for (let level = 1; level <= 2 && iconColors(layer).size + 2 > target; level++) layer = render(level);
  const used = iconColors(layer);
  const spare = shuffled(
    rng,
    PALETTE.map((c) => c.key).filter((k) => !used.has(k) && k !== "a" && k !== "b"),
  );
  const wallColors = spare.slice(0, Math.max(2, target - used.size));
  const canvas = new Canvas(width, height, wallColors[0] as string);
  paintWallpaper(canvas, group, p.tile_size, wallColors, rng);
  layer.cells.forEach((k, i) => {
    if (k !== ".") canvas.cells[i] = k;
  });
  return {
    grid: { width, height, rows: canvas.rows() },
    fidelity: null,
    detail: `${group}、单元 ${p.tile_size}、主图标 ${heroTemplate.key}×${scale}、小图标 ${small.length}`,
  };
}

/** 候选 k 用 `splitMix64(seed)` 的第 k 个输出：加候选不改前面的。 */
export const patternMotifCandidates = (p: PatternMotifParams, size: ArtSize, seed: number) =>
  splitMix64(BigInt(seed), p.candidates).map((s) => patternMotif(p, size, s));

export const artPatternMotif = defineLeafChain(
  {
    ...PATTERN_MOTIF,
    description:
      "背景是按壁纸群对称的平铺花纹，前景是手画像素图标（放大的主图标 + 泊松盘摆放的小图标），图标带 1 珠闭合深色描边；出若干候选（默认 6），共用评估器评估、共用选择器挑选后落件。免费、同参数同种子同图",
  },
  PatternMotifParams,
  patternMotifCandidates,
);
