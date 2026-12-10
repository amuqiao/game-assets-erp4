// 色差（B2-0005 §3）：sRGB → CIELAB（D65）→ CIEDE2000（Sharma, Wu, Dalal 2005）。只在服务端用：三角与幂函数的
// 末位在不同引擎上可能不同，`src/shared` 只放整数规则（ADR-0028）。自研理由见 B2-0005「自研说明」。
import { PALETTE } from "../../shared/core/palette.ts";

export type Lab = readonly [number, number, number];

const linear = (c: number): number => {
  const v = c / 255;
  return v > 0.04045 ? ((v + 0.055) / 1.055) ** 2.4 : v / 12.92;
};

const f = (t: number): number => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);

/** sRGB（0–255）的 CIELAB 坐标，参考白 D65。 */
export function rgbToLab(r: number, g: number, b: number): Lab {
  const [lr, lg, lb] = [linear(r), linear(g), linear(b)];
  const x = (0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb) / 0.95047;
  const y = 0.2126729 * lr + 0.7151522 * lg + 0.072175 * lb;
  const z = (0.0193339 * lr + 0.119192 * lg + 0.9503041 * lb) / 1.08883;
  const [fx, fy, fz] = [f(x), f(y), f(z)];
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

const RAD = Math.PI / 180;
const POW25_7 = 25 ** 7;

/** CIEDE2000 色差；`kL` 是明度的参数因子（默认 1；`kL = 2` 时明度差的权重减半，CIE 给纺织品的参数）。 */
export function deltaE2000([L1, a1, b1]: Lab, [L2, a2, b2]: Lab, kL = 1): number {
  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cm7 = ((C1 + C2) / 2) ** 7;
  const G = 0.5 * (1 - Math.sqrt(Cm7 / (Cm7 + POW25_7)));
  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);
  const hue = (a: number, b: number): number => (a === 0 && b === 0 ? 0 : (Math.atan2(b, a) / RAD + 360) % 360);
  const h1p = hue(a1p, b1);
  const h2p = hue(a2p, b2);
  const dLp = L2 - L1;
  const dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) {
    const d = h2p - h1p;
    dhp = Math.abs(d) <= 180 ? d : d > 180 ? d - 360 : d + 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp / 2) * RAD);
  const Lpm = (L1 + L2) / 2;
  const Cpm = (C1p + C2p) / 2;
  let hpm = h1p + h2p;
  if (C1p * C2p !== 0)
    hpm =
      Math.abs(h1p - h2p) <= 180 ? (h1p + h2p) / 2 : h1p + h2p < 360 ? (h1p + h2p + 360) / 2 : (h1p + h2p - 360) / 2;
  const T =
    1 -
    0.17 * Math.cos((hpm - 30) * RAD) +
    0.24 * Math.cos(2 * hpm * RAD) +
    0.32 * Math.cos((3 * hpm + 6) * RAD) -
    0.2 * Math.cos((4 * hpm - 63) * RAD);
  const dTheta = 30 * Math.exp(-(((hpm - 275) / 25) ** 2));
  const Cpm7 = Cpm ** 7;
  const RC = 2 * Math.sqrt(Cpm7 / (Cpm7 + POW25_7));
  const SL = 1 + (0.015 * (Lpm - 50) ** 2) / Math.sqrt(20 + (Lpm - 50) ** 2);
  const SC = 1 + 0.045 * Cpm;
  const SH = 1 + 0.015 * Cpm * T;
  const RT = -Math.sin(2 * dTheta * RAD) * RC;
  return Math.sqrt((dLp / (kL * SL)) ** 2 + (dCp / SC) ** 2 + (dHp / SH) ** 2 + RT * (dCp / SC) * (dHp / SH));
}

/** 调色板各色的 Lab，与 `PALETTE` 同序。 */
export const PALETTE_LAB: readonly Lab[] = PALETTE.map((c) => rgbToLab(...c.rgb));
const PALETTE_INDEXES: readonly number[] = PALETTE.map((_, i) => i);

/**
 * 像素映射到调色板时的明度参数因子：2。模型画的颜色多半不在 51 色里，到最近色的色差常在 8–15，超出 CIEDE2000 标定的
 * 小色差范围；kL = 1 时明度差压过色相差，正红被映射成同明度的红棕、深青变灰。实测（4 张角色 + 4 张背景原图）kL = 2 的
 * 色相误差与彩色变灰的比例都最低。色板之间的比较（合并、准入）仍用 kL = 1。
 */
export const PIXEL_MATCH_KL = 2;

/** 像素色最近的调色板序号（`allowed` 里挑，默认全部；平局取序号小的）。 */
export function nearestPalette(lab: Lab, allowed: readonly number[] = PALETTE_INDEXES): number {
  let best = allowed[0] as number;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const i of allowed) {
    const d = deltaE2000(lab, PALETTE_LAB[i] as Lab, PIXEL_MATCH_KL);
    if (d < bestDistance) {
      bestDistance = d;
      best = i;
    }
  }
  return best;
}

/** 两个调色板序号之间的色差。 */
export const paletteDistance = (i: number, j: number): number =>
  deltaE2000(PALETTE_LAB[i] as Lab, PALETTE_LAB[j] as Lab);

/** `#rrggbb`。 */
export const hexOf = (r: number, g: number, b: number): string =>
  `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
