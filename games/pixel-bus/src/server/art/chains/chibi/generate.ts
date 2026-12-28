// 程序 Q 版的生成器（B2-0016 §7）：六种动物与三种手持物的分层构图，同种子同图（SplitMix64 的五条子流）。
//   1 取色      描边深色、主体主色、浅色必有；背景至少 3 色；高光、腮红、阴影在颜色预算够时各占一色，不够借用。
//   2 主体      按物种区分耳形、脸型和固有色，椭圆、三角与矩形拼出轮廓和单侧手持物；
//              头与身体的下外缘画阴影色。
//   3 背景      两层值噪声 + 竖向梯度 → 量化成 `bg_bands` 档色带（色带按洗牌后的背景色循环，相邻必异色）；
//              部分色带交界在低档一侧描 1 像素彩线；超过 `bg_max_area` 的同色块沿半档等值线再描一条线。
//   4 点缀      背景上十字星 / 2×2 圆点（只落在 5×5 同色处）；主体大部件上撒少量对称小斑。
//   5 描边      主体格四邻有背景 → 描边色（内侧 1 像素，8 连通细线）；两个「接缝」部件相接处在下层一侧描线。
//   6 高光      眼睛左上一颗白点；再按 `sparkle` 撒孤点高光——只落在本格与四邻同色、八邻没有别的高光处（真孤点）。
// 颜色数如实报告（按预算取色，6–16 都能精确命中旋钮）。

import { PALETTE_LAB, paletteDistance } from "../../../../shared/artwork/color.ts";
import { PALETTE } from "../../../../shared/core/palette.ts";
import { SplitMix64, splitMix64 } from "../../../../shared/core/random.ts";
import { generatePortrait } from "./portrait.ts";

export interface ChibiKnobs {
  /** 颜色预算（含描边色），17×18 为 2–6，其余为 6–16。 */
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
  /** 背景同色连通块超过这个面积（珠）就沿半档等值线再分；0 不分。默认 90 珠（约 2 到 3 车）。 */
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
const DARK = ["a"];
const CHEEK = ["Y", "T", "r", "l"];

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
  readonly mirror: boolean;
  readonly shape: "ellipse" | "triangle" | "cone" | "box";
}

export function generateChibi(
  width: number,
  height: number,
  knobs: ChibiKnobs,
  seed: bigint,
): { grid: { width: number; height: number; rows: string[] }; colors: number; title: string } {
  if (width === 17 && height === 18) return generatePortrait(knobs.colors, knobs.subject_scale, seed);
  const [s0, s1, s2, s3, s4] = splitMix64(seed, 5).map((s) => new SplitMix64(s)) as SplitMix64[];
  const rp = s0 as SplitMix64;
  const rs = s1 as SplitMix64;
  const rb = s2 as SplitMix64;
  const rk = s3 as SplitMix64;
  const rd = s4 as SplitMix64;
  const N = width * height;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 8 || height < 8)
    throw new RangeError("chibi canvas must have at least 8 cells on each axis");
  if (!Number.isInteger(knobs.colors) || knobs.colors < 6 || knobs.colors > 16)
    throw new RangeError("chibi colour budget must be an integer in 6..16");
  const cx = (width - 1) / 2;
  const species = rs.below(6);

  // 1 取色：描边深色、主体主色、浅色（肚皮/脸）、腮红、高光白，其余给背景。
  const used = new Set<number>();
  const take = (pool: readonly string[]) => {
    const free = pool.filter((k) => !used.has(idx(k)));
    const c = idx(pick(rp, free.length > 0 ? free : pool));
    used.add(c);
    return c;
  };
  const outline = take(DARK);
  // 物种固有色与脸部浅色固定成对，背景和衣服再做变化。
  const coats = [
    ["u", "r"],
    ["f", "r"],
    ["d", "f"],
    ["B", "y"],
    ["I", "f"],
    ["p", "w"],
  ] as const;
  const coat = coats[species] as readonly string[];
  const main = take([coat[0] as string]);
  const second = take([coat[1] as string]);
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
  const gardens = [
    ["G", "E", "J", "Y", "w", "D", "O", "v", "B", "T", "R", "l", "y"],
    ["Y", "T", "O", "G", "w", "R", "E", "B", "v", "J", "l", "D", "y"],
    ["D", "y", "B", "w", "G", "E", "v", "Y", "O", "J", "T", "l", "R"],
  ];
  const garden = pick(rp, gardens);
  for (let i = 0; i < bgCount; i++) {
    const free = garden.map(idx).filter((c) => !used.has(c));
    if (free.length === 0) break;
    const c = free[0] as number;
    used.add(c);
    bg.push(c);
  }
  const cheek = ownCheek ? cheekOwn : (bg.find((c) => CHEEK.map(idx).includes(c)) ?? (bg[0] as number));

  // 2 主体：头 + 身体 + 耳 + 手 + 脚，再叠肚皮、眼、腮红、嘴。坐标 y 为行，dx = |x − 中轴|。
  const S = knobs.subject_scale * Math.min(width / 38, height / 52);
  const headY = height * uni(rs, 0.36, 0.4);
  const hrx = (species === 5 ? 11.7 : 13.2) * S * uni(rs, 0.97, 1.05);
  const hry = (species === 3 ? 8.6 : 10.8) * S;
  const brx = hrx * uni(rs, 0.6, 0.8);
  const bry = 10 * S * uni(rs, 0.8, 1.1);
  const bodyY = headY + hry * 0.8 + bry * 0.6;
  const earKind = species; // 熊、兔、猫、蛙、企鹅、狐狸
  const parts: Part[] = [];
  const P = (
    ox: number,
    oy: number,
    rx: number,
    ry: number,
    color: number,
    seam: boolean,
    spots = false,
    mirror = true,
    shape: Part["shape"] = "ellipse",
  ) => parts.push({ ox, oy, rx, ry, color, seam, spots, mirror, shape });
  // 下层在前。
  P(brx * 0.55, bodyY + bry * 0.85, 4 * S, 2.6 * S, main, true); // 脚
  P(0, bodyY, brx, bry, main, true, true); // 身体
  P(brx * 0.95, bodyY - bry * 0.2, 2.8 * S, 5 * S, main, true); // 手
  // 围巾把衣服与头部区分，末端垂在一侧，避免每张都像正面证件照。
  const scarf = bg[0] as number;
  P(0, bodyY - bry * 0.68, brx * 0.95, 2.1 * S, scarf, true, false, true, "box");
  P(brx * 0.45, bodyY - bry * 0.22, 1.9 * S, 4.3 * S, scarf, true, false, false, "box");
  if (earKind === 0) {
    P(hrx * 0.7, headY - hry * 0.8, 4.5 * S, 4.5 * S, main, true);
    P(hrx * 0.7, headY - hry * 0.8, 2.3 * S, 2.3 * S, cheek, false);
  } else if (earKind === 1) {
    P(hrx * 0.45, headY - hry * 1.2, 2.8 * S, 7 * S, main, true);
    P(hrx * 0.45, headY - hry * 1.2, 1.3 * S, 5 * S, cheek, false);
  } else if (earKind === 2 || earKind === 5) {
    P(hrx * 0.7, headY - hry * 0.86, 4.7 * S, 6.7 * S, main, true, false, true, "triangle");
    P(hrx * 0.7, headY - hry * 0.8, 2.3 * S, 3.8 * S, cheek, false, false, true, "triangle");
  } else if (earKind === 3) {
    P(hrx * 0.58, headY - hry * 0.77, 4.6 * S, 5.5 * S, main, true);
  }
  P(0, headY, hrx, hry, main, true, true); // 头
  P(0, bodyY + bry * 0.15, brx * 0.6, bry * 0.65, second, false); // 肚皮
  P(0, headY + hry * 0.35, hrx * 0.55, hry * 0.45, second, false); // 口鼻区
  const eyeR = Math.max(1.1, 3.1 * S);
  const expression = rs.below(4);
  const eyeY = headY - hry * (species === 3 ? 0.48 : 0.08);
  if (species === 4) P(hrx * 0.37, headY, hrx * 0.45, hry * 0.76, second, false);
  P(hrx * 0.42, eyeY, eyeR * 0.9, eyeR * (expression === 1 ? 0.25 : 1.22), outline, false); // 眼
  P(hrx * 0.65, headY + hry * 0.4, 2.2 * S, 1.3 * S, cheek, false); // 腮红
  P(0, headY + hry * 0.22, 1.2, 0.9, outline, false); // 鼻

  // 每个角色抱着一个偏向右侧的小物件，手覆盖物件边缘。
  const prop = rs.below(3);
  const propX = brx * 0.43;
  const propY = bodyY + bry * 0.26;
  const propColor = bg[1] as number;
  if (prop === 0) {
    P(propX + 3.5 * S, propY, 3 * S, 3.5 * S, propColor, true, false, false);
    P(propX + 3.5 * S, propY, 1.7 * S, 2.2 * S, second, false, false, false);
    P(propX, propY, 4.3 * S, 4.5 * S, propColor, true, false, false, "box");
    P(propX, propY - 4 * S, 4 * S, 1.1 * S, second, false, false, false);
  } else if (prop === 1) {
    P(propX, propY + 2.1 * S, 4.5 * S, 5.1 * S, propColor, true, false, false, "cone");
    P(propX, propY - 2 * S, 5.4 * S, 3.8 * S, cheek, true, false, false);
    P(propX - 1.3 * S, propY - 3.1 * S, 1.7 * S, 1.2 * S, highlight, false, false, false);
  } else {
    P(propX, propY, 5.6 * S, 4.3 * S, propColor, true, false, false, "box");
    P(propX, propY - 2.3 * S, 5 * S, 3.8 * S, second, false, false, false, "triangle");
  }
  P(propX - 4.1 * S, propY + 1.4 * S, 2.2 * S, 2.1 * S, main, true, false, false);
  const part = new Int16Array(N).fill(-1);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const dx = x - cx;
      parts.forEach((p, i) => {
        const u = ((p.mirror ? Math.abs(dx) : dx) - p.ox) / p.rx;
        const v = (y - p.oy) / p.ry;
        const inside =
          p.shape === "triangle"
            ? v >= -1 && v <= 1 && Math.abs(u) <= (v + 1) / 2
            : p.shape === "cone"
              ? v >= -1 && v <= 1 && Math.abs(u) <= (1 - v) / 2
              : p.shape === "box"
                ? Math.abs(u) <= 1 && Math.abs(v) <= 1
                : u * u + v * v <= 1;
        if (inside) part[y * width + x] = i;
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
  // 有方向的远景和中景，低频噪声只改变轮廓，不主导画面。
  const scene = rb.below(3);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const u = x / width;
      const v = y / height;
      const curve =
        scene === 0
          ? Math.sin(u * 5 + v * 2) * 0.09
          : scene === 1
            ? Math.sin(u * 4 - v * 5) * 0.1
            : Math.cos(u * 5 - v) * 0.12;
      field[y * width + x] = Math.max(0, Math.min(0.999, v * 0.77 + curve + (field[y * width + x] as number) * 0.17));
    }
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
      const free = bg.filter((c) => !avoid.includes(c));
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
              bg.filter((c) => c !== base),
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
            bg.filter((c) => c !== base),
          );
    if (sp.length > 0) spare.splice(spare.indexOf(dc), 1);
    const shape = rb.below(2) === 0 ? [0, -1, 1, -width, width] : [0, 1, width, width + 1];
    for (const o of shape) at[i + o] = dc;
    d++;
  }
  // 远景云朵、太阳和两侧的叶片都放在主体后面，只占少量边缘空间。
  const backdropOval = (px: number, py: number, rx: number, ry: number, color: number) => {
    for (const i of bgCells) {
      const x = i % width;
      const y = (i - x) / width;
      if ((((x / width) * 38 - px) / rx) ** 2 + (((y / height) * 52 - py) / ry) ** 2 <= 1) at[i] = color;
    }
  };
  backdropOval(32, 5, 3.4, 3.4, highlight);
  backdropOval(3, 7, 4.5, 1.8, second);
  backdropOval(6, 6, 2.4, 2.1, second);
  backdropOval(2, 44, 2.5, 5.2, bg[bg.length - 1] as number);
  backdropOval(36, 39, 2.4, 5.2, bg[bg.length - 1] as number);

  // 4 主体花纹：在可撒斑点的大部件里撒 2×2 或十字小斑（用背景色或浅色）。
  const spotColors = [second];
  const spotCells = [...Array(N).keys()].filter(
    (i) =>
      (part[i] as number) >= 0 && (parts[part[i] as number] as Part).spots && Math.floor(i / width) > bodyY - bry * 0.4,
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

  // 6 高光与表情：大画幅保留两格高光，弯眼表达开心；嘴位于鼻下，不能和鼻子挤成一个点。
  {
    const dot = (x: number, y: number, color: number) => {
      const px = Math.round(x);
      const py = Math.round(y);
      if (px >= 0 && px < width && py >= 0 && py < height) at[py * width + px] = color;
    };
    for (const side of [-1, 1]) {
      const x = cx + side * hrx * 0.42;
      if (expression === 1) {
        dot(x - eyeR * 0.65, eyeY, outline);
        dot(x, eyeY - Math.max(1, S), outline);
        dot(x + eyeR * 0.65, eyeY, outline);
      } else {
        const hx = Math.round(x - Math.max(0.5, S));
        const hy = Math.round(eyeY - Math.max(0.5, S));
        dot(hx, hy, highlight);
        if (S >= 0.8) dot(hx, hy + 1, highlight);
        if (expression === 3) dot(x + S, eyeY + S, second);
      }
    }
    const mouthY = headY + hry * 0.58;
    const smile = Math.max(1, Math.round((species === 3 ? 3 : 2) * S));
    for (let x = -smile; x <= smile; x++) {
      dot(cx + x, mouthY + (Math.abs(x) === smile ? 0 : 1), outline);
    }
    if (expression === 2 && S >= 0.75) {
      dot(cx, mouthY + 2, outline);
      dot(cx, mouthY + 1, cheek);
    }
    // 杯子的杯口、把手与热气，甜筒的格纹、信封的折线在小画幅也有明确形状。
    const x = cx + propX;
    if (prop === 0) {
      for (let dx = -2; dx <= 2; dx++) dot(x + dx * S, propY - 3 * S, outline);
      dot(x - S, propY - 7 * S, second);
      dot(x, propY - 8 * S, second);
      dot(x - S, propY - 9 * S, second);
    } else if (prop === 1) {
      for (let n = 0; n < 3; n++) dot(x - (2 - n) * S, propY + n * S, outline);
    } else {
      for (let dx = -3; dx <= 3; dx++) dot(x + dx * S, propY - Math.abs(dx) * 0.5 * S, outline);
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
    if (subject[i] === 1 && (y < headY + hry * 0.8 || unit(rd) >= knobs.subject_sparkle)) continue;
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

  // 道具或耳朵可能盖住一种预算色。只在同色的背景块里画成簇的花瓣，保留原色和所有五官。
  const counts = new Map<number, number>();
  for (const c of at) counts.set(c, (counts.get(c) ?? 0) + 1);
  const petals = [0, 1, width, width + 1];
  for (const color of used) {
    if (counts.has(color)) continue;
    let placed = false;
    for (let inset = 0; inset < width / 2 && !placed; inset++) {
      for (let y = height - 3; y >= 0 && !placed; y--) {
        for (const x of [inset, width - 2 - inset]) {
          const i = y * width + x;
          const base = at[i] as number;
          const count = counts.get(base) as number;
          if (count <= petals.length || !petals.every((o) => subject[i + o] === 0 && at[i + o] === base)) continue;
          for (const o of petals) at[i + o] = color;
          counts.set(base, count - petals.length);
          counts.set(color, petals.length);
          placed = true;
          break;
        }
      }
    }
  }
  const rows = Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) => (PALETTE[at[y * width + x] as number] as { key: string }).key).join(""),
  );
  const hero = ["棕熊", "小兔", "小猫", "青蛙", "企鹅", "小狐狸"][species];
  const story = ["的热可可", "的冰淇淋", "的第一封信"][prop];
  return { grid: { width, height, rows }, colors: new Set(rows.join("")).size, title: `${hero}${story}` };
}
