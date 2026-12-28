// 直接在目标格中心判定轮廓和色块，描边按格计算。小图省去细碎反光，大图保留宽色带。

import type { Grid } from "../../../../shared/artwork/image.ts";
import { EMPTY_CELL } from "../../../../shared/core/palette.ts";

export const MOTIFS = { ladybug: "瓢虫", strawberry: "草莓", heart: "爱心", star: "星星" } as const;
export type Motif = keyof typeof MOTIFS;
type Shape = (x: number, y: number) => boolean;
const oval = (x: number, y: number, w: number, h: number) => (x / w) ** 2 + (y / h) ** 2 <= 1;
const heart: Shape = (x, y) =>
  y < -0.32 ? oval(x - 0.43, y + 0.32, 0.535, 0.57) : x <= 0.965 - 0.97 * ((y + 0.32) / 1.28) ** 1.65;
const berry: Shape = (x, y) => oval(x / (1 - 0.42 * y), y - 0.08, 0.81, 0.91);
const leaf: Shape = (x, y) =>
  oval(x, y + 0.7, 0.17, 0.3) ||
  oval(x - 0.28, y + 0.63, 0.45, 0.12) ||
  oval((x - 0.23) * 0.8 - (y + 0.56) * 0.6, (x - 0.23) * 0.6 + (y + 0.56) * 0.8, 0.14, 0.37);
const wings: Shape = (x, y) => oval(x, y - 0.24, 0.97, 0.75);
const bug: Shape = (x, y) =>
  wings(x, y) ||
  oval(x, y + 0.39, 0.51, 0.35) ||
  (x > 0.25 && Math.abs(Math.hypot(x - 0.58, y + 0.57) - 0.34) <= 0.071 && y < -0.57) ||
  oval(x - 0.91, y + 0.57, 0.078, 0.11);
// 五角星每个扇区由两条边围合，尖角略收圆。
const star: Shape = (x, y) => {
  const t = Math.abs(
    Math.atan2(x, 0.04 - y) - (Math.round((Math.atan2(x, 0.04 - y) * 5) / (2 * Math.PI)) * 2 * Math.PI) / 5,
  );
  const r = Math.hypot(x, y - 0.04);
  return r <= 1.03 && r * (Math.cos(t) + 1.72 * Math.sin(t)) <= 1.12;
};
const silhouettes: Record<Motif, Shape> = {
  ladybug: bug,
  strawberry: (x, y) => berry(x, y) || leaf(x, y),
  heart,
  star,
};
const spots = [
  [0.34, -0.19],
  [0.71, 0.22],
  [0.37, 0.58],
] as const;
const pips = [
  [0, -0.15],
  [0.47, -0.16],
  [0.24, 0.22],
  [0, 0.6],
  [0.47, 0.49],
] as const;
export function drawIcon(width: number, height: number, motif: Motif, seed: number): Grid {
  const shape = silhouettes[motif];
  const small = width < 24;
  const dx = 2 / width,
    dy = 2 / height;
  const left = seed % 2 === 0 ? 1 : -1;
  const pixel = (col: number, row: number) => {
    const u = (col + 0.5) * dx - 1;
    const x = Math.abs(u),
      y = (row + 0.5) * dy - 1;
    const lit = u * left;
    if (!shape(x, y)) return EMPTY_CELL;
    const edge = (inset: number) =>
      !shape(x + dx * inset, y) ||
      !shape(Math.abs(x - dx * inset), y) ||
      !shape(x, y - dy * inset) ||
      !shape(x, y + dy * inset);
    if (motif === "ladybug") {
      if (
        !wings(x, y) ||
        x < 0.066 ||
        spots.some(([cx, cy]) => oval(x - cx, y - cy, small ? 0.15 : 0.137, small ? 0.137 : 0.115))
      )
        return "a";
      if (small) return "n";
      if (edge(1)) return "a";
      if (oval(lit + 0.57, y + 0.12, 0.085, 0.072)) return "f";
      if (y > 0.68 || (edge(3) && lit > 0)) return "o";
      if (y > 0.43) return "g";
      return lit < 0 && edge(3) ? "k" : "n";
    }
    if (edge(width >= 36 ? 1.5 : 1)) return "a";
    if (motif === "strawberry") {
      if (leaf(x, y)) return !small && lit < 0 ? "y" : "B";
      if (pips.some(([cx, cy]) => oval(x - cx, y - cy, 0.078, 0.094))) return "w";
      if (y > 0.54 || lit > 0.52) return "g";
      if (!small && oval(lit + 0.57, y + 0.33, 0.11, 0.06)) return "f";
      return lit < 0 && edge(2.6) ? "k" : "j";
    }
    const gold = motif === "star";
    if (gold) {
      if (oval(x - 0.21, y - 0.035, 0.066, 0.118)) return "a";
      if (oval(x - 0.36, y - 0.18, 0.1, 0.063)) return "h";
    }
    if (oval(lit + (gold ? 0.14 : 0.5), y + (gold ? 0.37 : 0.6), gold ? 0.072 : 0.145, 0.094)) return "f";
    if (y > 0.37 && edge(2.7)) return gold ? "t" : "o";
    if ((lit > 0.1 && edge(2.6)) || y > 0.45) return gold ? "v" : "g";
    if (lit < 0.02 && edge(2.5)) return gold ? "x" : "k";
    return gold ? "w" : "j";
  };
  return {
    width,
    height,
    rows: Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => pixel(x, y)).join("")),
  };
}
