// 程序 Q 版的生成器（B2-0016 §7，研究原型「程序生图 v2」）：多尺度分层构图，同种子同图（只用 SplitMix64 的五条子流）。
//   1 取色      描边深色、主体主色、浅色必有；背景至少 3 色；高光、腮红、阴影在颜色预算够时各占一色，不够借用。
//   2 主体      左右对称的椭圆部件（脚、身体、手、耳、头，再叠肚皮、口鼻区、眼、腮红、鼻），画家算法后者覆盖前者；
//              头与身体的下外缘画阴影色。
//   3 背景      两层值噪声 + 竖向梯度 → 量化成 `bg_bands` 档色带（色带按洗牌后的背景色循环，相邻必异色）；
//              部分色带交界在低档一侧描 1 像素彩线；超过 `bg_max_area` 的同色块沿半档等值线再描一条线。
//   4 点缀      背景上十字星 / 2×2 圆点（只落在 5×5 同色处）；主体大部件上撒少量对称小斑。
//   5 描边      主体格四邻有背景 → 描边色（内侧 1 像素，8 连通细线）；两个「接缝」部件相接处在下层一侧描线。
//   6 高光      眼睛左上一颗白点；再按 `sparkle` 撒孤点高光——只落在本格与四邻同色、八邻没有别的高光处（真孤点）。
// 颜色数如实报告（按预算取色，6–16 都能精确命中旋钮）。
import { PALETTE } from "../../../../shared/palette.ts";
import { SplitMix64, splitMix64 } from "../../../../shared/random.ts";
import { PALETTE_LAB, paletteDistance } from "../../color.ts";

export interface ChibiKnobs {
  /** 目标颜色数（含描边色），6–16。 */
  readonly colors: number;
  /** 主体尺度，占画面的比例感，0.5–1.3。 */
  readonly subject_scale: number;
  /** 背景值噪声的格点间距（珠），越大色带越宽缓。 */
  readonly bg_scale: number;
  /** 背景色带数（噪声值 0–1 分几档）。 */
  readonly bg_bands: number;
  /** 竖向梯度权重：越大越像上天下地的横向分层。 */
  readonly bg_tilt: number;
  /** 色带交界描彩线的概率。 */
  readonly bg_lines: number;
  /** 背景同色连通块超过这个面积（珠）就沿半档等值线再分；0 不分。默认取 2 车（38×52 的 Smax 45 × 2）。 */
  readonly bg_max_area: number;
  /** 背景点缀（十字星、2×2 圆点）密度：每 100 珠背景的个数。 */
  readonly bg_decor: number;
  /** 高光点缀密度：孤点高光数 ÷ 总格数。 */
  readonly sparkle: number;
  /** 落在主体上的高光的接受率（0 只撒背景，1 与背景同密度）。 */
  readonly subject_sparkle: number;
  /** 主体内部花纹（斑点）密度：每 100 珠主体面积的斑点数。 */
  readonly subject_spots: number;
  /** 主体阴影：头与身体上归一化半径 ≥ 此值的下侧外缘改阴影色；0 不画。 */
  readonly shade: number;
  /** 0 不描边，1 主体外轮廓与部件接缝描 1 像素。 */
  readonly outline: number;
}

export const CHIBI_DEFAULT: ChibiKnobs = {
  colors: 12,
  subject_scale: 1.1,
  bg_scale: 10,
  bg_bands: 8,
  bg_tilt: 1,
  bg_lines: 0.4,
  bg_max_area: 90,
  bg_decor: 1.5,
  sparkle: 0.005,
  subject_sparkle: 0.15,
  subject_spots: 0.4,
  shade: 0.75,
  outline: 1,
};

/**
 * 推荐区间（研究实测稳的范围，旋钮不填时按候选在这里抽）。高光密度按评估器 p3 版本 5 的平坦区孤点占比上沿收窄到
 * 0.003–0.007：原型的 0.02 让孤点高光多落在平坦色块里，平坦区孤点占比中位 0.46，全部越界。
 */
export const CHIBI_RECOMMENDED: Readonly<Record<keyof ChibiKnobs, readonly [number, number]>> = {
  colors: [10, 16],
  subject_scale: [0.95, 1.2],
  bg_scale: [8, 12],
  bg_bands: [6, 10],
  bg_tilt: [0.5, 1.5],
  bg_lines: [0.2, 0.6],
  bg_max_area: [90, 90],
  bg_decor: [0.5, 2.5],
  sparkle: [0.003, 0.007],
  subject_sparkle: [0.15, 0.15],
  subject_spots: [0.4, 0.4],
  shade: [0.7, 0.85],
  outline: [1, 1],
};

const unit = (rng: SplitMix64) => Number(rng.next() >> 11n) / 2 ** 53;
const uni = (rng: SplitMix64, lo: number, hi: number) => lo + (hi - lo) * unit(rng);
const pick = <T>(rng: SplitMix64, arr: readonly T[]): T => arr[rng.below(arr.length)] as T;
const KEY_INDEX = new Map(PALETTE.map((c, i) => [c.key, i]));
const idx = (k: string) => KEY_INDEX.get(k) as number;

// 角色分组（调色板键，见 shared/palette.ts）。
const DARK = ["a", "K", "o", "g"];
const MAIN = ["r", "u", "l", "Y", "v", "x", "y", "B", "E", "G", "J", "R", "L", "t", "d", "T", "w"];
const LIGHT = ["f", "w", "T", "r", "L", "G", "x"];
const CHEEK = ["Y", "T", "r", "l"];
const BRIGHT = ["l", "Y", "v", "x", "y", "B", "E", "G", "J", "R", "L", "t", "r", "T", "w", "f", "d", "u"];

/** 两层值噪声（格点随机值 + smoothstep 双线性插值）加竖向梯度，归一到 [0, 1)。 */
function valueNoise(width: number, height: number, scale: number, rng: SplitMix64, tilt: number): Float64Array {
  const out = new Float64Array(width * height);
  for (const [cell, amp] of [
    [scale, 1],
    [scale / 2, 0.45],
  ] as const) {
    const gw = Math.ceil(width / cell) + 2;
    const gh = Math.ceil(height / cell) + 2;
    const lattice = Array.from({ length: gw * gh }, () => unit(rng));
    const ox = unit(rng) * cell;
    const oy = unit(rng) * cell;
    const sm = (t: number) => t * t * (3 - 2 * t);
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const fx = (x + ox) / cell;
        const fy = (y + oy) / cell;
        const ix = Math.floor(fx);
        const iy = Math.floor(fy);
        const tx = sm(fx - ix);
        const ty = sm(fy - iy);
        const v = (a: number, b: number) => lattice[(iy + b) * gw + ix + a] as number;
        const top = v(0, 0) * (1 - tx) + v(1, 0) * tx;
        const bot = v(0, 1) * (1 - tx) + v(1, 1) * tx;
        out[y * width + x] = (out[y * width + x] as number) + amp * (top * (1 - ty) + bot * ty);
      }
  }
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) out[y * width + x] = (out[y * width + x] as number) + (tilt * y) / height;
  let mn = Infinity;
  let mx = -Infinity;
  for (const v of out) {
    mn = Math.min(mn, v);
    mx = Math.max(mx, v);
  }
  for (let i = 0; i < out.length; i++) out[i] = ((out[i] as number) - mn) / (mx - mn + 1e-9);
  return out;
}

interface Part {
  /** 椭圆中心相对中轴的水平偏移（成对出现在两侧）、竖直位置、半径。 */
  readonly ox: number;
  readonly oy: number;
  readonly rx: number;
  readonly ry: number;
  readonly color: number;
  /** 与下层部件交界处描线（接缝）。 */
  readonly seam: boolean;
  /** 能在其内撒斑点的大块。 */
  readonly spots: boolean;
}

export function generateChibi(
  width: number,
  height: number,
  knobs: ChibiKnobs,
  seed: bigint,
): { grid: { width: number; height: number; rows: string[] }; colors: number } {
  const [s0, s1, s2, s3, s4] = splitMix64(seed, 5).map((s) => new SplitMix64(s)) as SplitMix64[];
  const rp = s0 as SplitMix64;
  const rs = s1 as SplitMix64;
  const rb = s2 as SplitMix64;
  const rk = s3 as SplitMix64;
  const rd = s4 as SplitMix64;
  const N = width * height;
  const cx = (width - 1) / 2;

  // 1 取色：描边深色、主体主色、浅色（肚皮/脸）、腮红、高光白，其余给背景。
  const used = new Set<number>();
  const take = (pool: readonly string[]) => {
    const free = pool.filter((k) => !used.has(idx(k)));
    const c = idx(pick(rp, free.length > 0 ? free : pool));
    used.add(c);
    return c;
  };
  const outline = take(DARK);
  const main = take(MAIN);
  const second = take(LIGHT);
  // 预算：描边、主色、浅色必有，余下 r 色里背景至少 3 色；高光、腮红、阴影依次在预算够时各占一色，不够就借用。
  const r = knobs.colors - 3;
  // 高光优先纯白；纯白已被占用时取柠檬黄或金黄。
  const takeHighlight = () => {
    const white = idx("f");
    if (used.has(white)) return take(["x", "w"]);
    used.add(white);
    return white;
  };
  const highlight = r >= 4 ? takeHighlight() : second;
  const ownCheek = r >= 5;
  const cheekOwn = ownCheek ? take(CHEEK) : -1;
  // 阴影色：比主色暗（L* 低 8 以上）且色差最小、未被占用的一色；预算不够或没有就不画阴影。
  const shade = (() => {
    if (knobs.shade <= 0 || r < 6) return -1;
    const L0 = (PALETTE_LAB[main] as readonly number[])[0] as number;
    let best = -1;
    let bestD = Infinity;
    PALETTE.forEach((_, c) => {
      if (used.has(c)) return;
      if (((PALETTE_LAB[c] as readonly number[])[0] as number) > L0 - 8) return;
      const d = paletteDistance(c, main);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    });
    return best;
  })();
  if (shade >= 0) used.add(shade);
  const bgCount = Math.max(3, knobs.colors - used.size);
  const bg: number[] = [];
  for (let i = 0; i < bgCount; i++) {
    const free = BRIGHT.map(idx).filter((c) => !used.has(c));
    if (free.length === 0) break;
    const c = pick(rp, free);
    used.add(c);
    bg.push(c);
  }
  const cheek = ownCheek ? cheekOwn : (bg.find((c) => CHEEK.map(idx).includes(c)) ?? (bg[0] as number));

  // 2 主体：头 + 身体 + 耳 + 手 + 脚，再叠肚皮、眼、腮红、嘴。坐标 y 为行，dx = |x − 中轴|。
  const S = knobs.subject_scale;
  const headY = height * uni(rs, 0.3, 0.4);
  const hrx = 15 * S * uni(rs, 0.85, 1.1);
  const hry = 11 * S * uni(rs, 0.85, 1.1);
  const brx = hrx * uni(rs, 0.6, 0.8);
  const bry = 10 * S * uni(rs, 0.8, 1.1);
  const bodyY = headY + hry * 0.8 + bry * 0.6;
  const earKind = rs.below(3); // 0 圆耳 1 长耳 2 无耳
  const parts: Part[] = [];
  const P = (ox: number, oy: number, rx: number, ry: number, color: number, seam: boolean, spots = false) =>
    parts.push({ ox, oy, rx, ry, color, seam, spots });
  // 下层在前。
  P(brx * 0.55, bodyY + bry * 0.85, 4 * S, 2.6 * S, main, true); // 脚
  P(0, bodyY, brx, bry, main, true, true); // 身体
  P(brx * 0.95, bodyY - bry * 0.2, 2.8 * S, 5 * S, main, true); // 手
  if (earKind === 0) {
    P(hrx * 0.7, headY - hry * 0.8, 4.5 * S, 4.5 * S, main, true);
    P(hrx * 0.7, headY - hry * 0.8, 2.3 * S, 2.3 * S, cheek, false);
  } else if (earKind === 1) {
    P(hrx * 0.45, headY - hry * 1.2, 2.8 * S, 7 * S, main, true);
    P(hrx * 0.45, headY - hry * 1.2, 1.3 * S, 5 * S, cheek, false);
  }
  P(0, headY, hrx, hry, main, true, true); // 头
  P(0, bodyY + bry * 0.15, brx * 0.6, bry * 0.65, second, false); // 肚皮
  P(0, headY + hry * 0.35, hrx * 0.55, hry * 0.45, second, false); // 口鼻区
  const eyeR = Math.max(1.6, 2.6 * S);
  P(hrx * 0.42, headY - hry * 0.05, eyeR * 0.9, eyeR * 1.25, outline, false); // 眼
  P(hrx * 0.65, headY + hry * 0.4, 2.2 * S, 1.3 * S, cheek, false); // 腮红
  P(0, headY + hry * 0.22, 1.2, 0.9, outline, false); // 鼻

  const part = new Int16Array(N).fill(-1);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const dx = Math.abs(x - cx);
      parts.forEach((p, i) => {
        const u = (dx - p.ox) / p.rx;
        const v = (y - p.oy) / p.ry;
        if (u * u + v * v <= 1) part[y * width + x] = i;
      });
    }
  const at = new Int32Array(N);
  const subject = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const p = part[i] as number;
    if (p >= 0) {
      subject[i] = 1;
      const q = parts[p] as Part;
      at[i] = q.color;
      if (shade >= 0 && q.spots) {
        const x = i % width;
        const y = (i - x) / width;
        const u = (Math.abs(x - cx) - q.ox) / q.rx;
        const v = (y - q.oy) / q.ry;
        if (u * u + v * v >= knobs.shade * knobs.shade && v > -0.25) at[i] = shade;
      }
    }
  }

  // 3 背景：低频值噪声 + 竖向梯度分成色带（天空、地面、弧形层），部分色带交界描 1 像素彩线，再撒点缀。
  const bgCells: number[] = [];
  for (let i = 0; i < N; i++) if (subject[i] === 0) bgCells.push(i);
  const field = valueNoise(width, height, knobs.bg_scale, rb, knobs.bg_tilt);
  const level = new Int32Array(N);
  for (let i = 0; i < N; i++) level[i] = Math.floor((field[i] as number) * knobs.bg_bands);
  // 色带按洗牌后的背景色循环取色：相邻色带必异色，色带够多时每种背景色都出现。
  const order = [...bg];
  for (let i = order.length - 1; i > 0; i--) {
    const j = rb.below(i + 1);
    [order[i], order[j]] = [order[j] as number, order[i] as number];
  }
  const bandColor = new Map<number, number>();
  const lo = Math.min(...level);
  const hi = Math.max(...level);
  for (let b = lo; b <= hi; b++) bandColor.set(b, order[(b - lo) % order.length] as number);
  // 没轮到色带的背景色优先给彩线与点缀。
  const spare = order.slice(Math.min(order.length, hi - lo + 1));
  const lineColor = new Map<number, number>();
  for (let b = lo; b < hi; b++)
    if (unit(rb) < knobs.bg_lines) {
      const avoid = [bandColor.get(b), bandColor.get(b + 1)];
      const free = [...bg, highlight, second].filter((c) => !avoid.includes(c));
      const sp = spare.filter((c) => !avoid.includes(c));
      const lc = sp.length > 0 ? (sp[0] as number) : pick(rb, free);
      if (sp.length > 0) spare.splice(spare.indexOf(lc), 1);
      lineColor.set(b, lc);
    }
  for (const i of bgCells) at[i] = bandColor.get(level[i] as number) as number;
  for (const i of bgCells) {
    const b = level[i] as number;
    const lc = lineColor.get(b);
    if (lc === undefined) continue;
    const x = i % width;
    for (const j of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width])
      if (j >= 0 && j < N && (level[j] as number) > b) {
        at[i] = lc;
        break;
      }
  }
  // 大色带再分：背景里超过 `bg_max_area` 珠的同色连通块，沿半档等值线（噪声值的小数部分跨 0.5 处）描一条彩线。
  if (knobs.bg_max_area > 0) {
    const comp = new Int32Array(N).fill(-1);
    const stack: number[] = [];
    for (const start of bgCells) {
      if (comp[start] !== -1) continue;
      const members: number[] = [];
      comp[start] = start;
      stack.push(start);
      while (stack.length > 0) {
        const c = stack.pop() as number;
        members.push(c);
        const x = c % width;
        for (const j of [x > 0 ? c - 1 : -1, x < width - 1 ? c + 1 : -1, c - width, c + width])
          if (j >= 0 && j < N && comp[j] === -1 && subject[j] === 0 && at[j] === at[start]) {
            comp[j] = start;
            stack.push(j);
          }
      }
      if (members.length <= knobs.bg_max_area) continue;
      const base = at[start] as number;
      const frac = (c: number) => (field[c] as number) * knobs.bg_bands - (level[c] as number);
      const sp = spare.filter((c) => c !== base);
      const lc =
        sp.length > 0
          ? (sp[0] as number)
          : pick(
              rb,
              [highlight, ...bg].filter((c) => c !== base),
            );
      if (sp.length > 0) spare.splice(spare.indexOf(lc), 1);
      for (const c of members) {
        if (frac(c) < 0.5) continue;
        const x = c % width;
        for (const j of [x > 0 ? c - 1 : -1, x < width - 1 ? c + 1 : -1, c - width, c + width])
          if (j >= 0 && j < N && comp[j] === start && frac(j) < 0.5) {
            at[c] = lc;
            break;
          }
      }
    }
  }
  // 点缀：十字星（5 珠）与 2×2 小圆点，只落在周围一圈同色的背景上。
  const clean = (i: number, r: number) => {
    const x = i % width;
    const y = (i - x) / width;
    if (x < r || y < r || x >= width - r || y >= height - r) return false;
    const c = at[i];
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        const j = i + dy * width + dx;
        if (subject[j] === 1 || at[j] !== c) return false;
      }
    return true;
  };
  const decor = Math.round((bgCells.length / 100) * knobs.bg_decor);
  for (let d = 0, tries = 0; d < decor && tries < decor * 40; tries++) {
    const i = pick(rb, bgCells);
    if (!clean(i, 2)) continue;
    const base = at[i] as number;
    const sp = spare.filter((c) => c !== base);
    const dc =
      sp.length > 0
        ? (sp[0] as number)
        : pick(
            rb,
            [highlight, ...bg].filter((c) => c !== base),
          );
    if (sp.length > 0) spare.splice(spare.indexOf(dc), 1);
    const shape = rb.below(2) === 0 ? [0, -1, 1, -width, width] : [0, 1, width, width + 1];
    for (const o of shape) at[i + o] = dc;
    d++;
  }
  // 4 主体花纹：在可撒斑点的大部件里撒 2×2 或十字小斑（用背景色或浅色）。
  const spotColors = [second, ...bg.slice(0, 2)];
  const spotCells = [...Array(N).keys()].filter(
    (i) => (part[i] as number) >= 0 && (parts[part[i] as number] as Part).spots,
  );
  const nSpots = Math.round((spotCells.length / 100) * knobs.subject_spots);
  for (let s = 0; s < nSpots; s++) {
    const c = pick(rk, spotCells);
    const x = c % width;
    const y = (c - x) / width;
    const sc = pick(rk, spotColors);
    const shape =
      rk.below(2) === 0
        ? [
            [0, 0],
            [1, 0],
            [0, 1],
            [1, 1],
          ]
        : [
            [0, 0],
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ];
    for (const [ddx, ddy] of shape) {
      for (const xx of [x + (ddx as number), width - 1 - (x + (ddx as number))]) {
        const yy = y + (ddy as number);
        if (xx < 0 || xx >= width || yy < 0 || yy >= height) continue;
        const j = yy * width + xx;
        if (part[j] === part[c]) at[j] = sc;
      }
    }
  }

  // 5 描边：主体格挨着背景（四邻）→ 描边色；接缝部件挨着另一个接缝部件且颜色相同时，下层那侧描线。
  if (knobs.outline === 1) {
    const line = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      if (subject[i] === 0) continue;
      const x = i % width;
      const pi = part[i] as number;
      for (const j of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
        if (j < 0 || j >= N) {
          continue;
        }
        if (subject[j] === 0) line[i] = 1;
        else {
          const pj = part[j] as number;
          if (pj > pi && (parts[pi] as Part).seam && (parts[pj] as Part).seam) line[i] = 1;
        }
      }
    }
    for (let i = 0; i < N; i++) if (line[i] === 1) at[i] = outline;
  }

  // 6 眼睛高光：每只眼左上一格白点。
  {
    const eye = parts.findIndex((p) => p.color === outline && p.rx > 1.5);
    const e = parts[eye] as Part;
    for (const sx of [-1, 1]) {
      const x = Math.round(cx + sx * e.ox - 0.5 * sx);
      const y = Math.round(e.oy - e.ry * 0.35);
      if (x >= 0 && x < width && y >= 0 && y < height) at[y * width + x] = highlight;
    }
  }

  // 7 高光点缀：真孤点——只在本格与四邻同色、周围 8 格没有已撒高光的位置放一个高光色像素。
  const target = Math.round(N * knobs.sparkle);
  const sparkled = new Uint8Array(N);
  let placed = 0;
  for (let tries = 0; placed < target && tries < target * 30; tries++) {
    const i = rd.below(N);
    const x = i % width;
    const y = (i - x) / width;
    if (x === 0 || y === 0 || x === width - 1 || y === height - 1) continue;
    const c = at[i] as number;
    if (c === outline) continue;
    if (subject[i] === 1 && unit(rd) >= knobs.subject_sparkle) continue;
    if (at[i - 1] !== c || at[i + 1] !== c || at[i - width] !== c || at[i + width] !== c) continue;
    let near = false;
    for (let dy = -1; dy <= 1 && !near; dy++)
      for (let dx = -1; dx <= 1; dx++) if (sparkled[i + dy * width + dx] === 1) near = true;
    if (near) continue;
    const h = c === highlight ? (bg[0] as number) : highlight;
    at[i] = h;
    sparkled[i] = 1;
    placed++;
  }

  const rows = Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) => (PALETTE[at[y * width + x] as number] as { key: string }).key).join(""),
  );
  return { grid: { width, height, rows }, colors: new Set(rows.join("")).size };
}
