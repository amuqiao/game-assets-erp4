// 画图的小工具：颜色换算、虚线框、对勾。不碰规则与动画状态。
import type Phaser from "phaser";
import type { Rect } from "../../../src/shared/index.ts";

export const hexNumber = (hex: string): number => Number.parseInt(hex.slice(1), 16);

export function lerpColor(a: number, b: number, t: number): number {
  const ch = (shift: number): number => {
    const x = (a >> shift) & 0xff;
    const y = (b >> shift) & 0xff;
    return Math.round(x + (y - x) * t);
  };
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

/** 画在 `color` 上的文字用深色还是白色（相对亮度）。 */
export function inkOn(color: number): string {
  const lum = (0.299 * ((color >> 16) & 0xff) + 0.587 * ((color >> 8) & 0xff) + 0.114 * (color & 0xff)) / 255;
  return lum > 0.62 ? "#1b1f27" : "#ffffff";
}

/** 沿矩形四边画虚线（参考像素乘 `k`）。 */
export function dashedRect(
  g: Phaser.GameObjects.Graphics,
  r: Rect,
  k: number,
  color: number,
  alpha: number,
  width = 1.6,
  dash = 6,
  gap = 4,
): void {
  g.lineStyle(width * k, color, alpha);
  const edge = (x0: number, y0: number, x1: number, y1: number): void => {
    const len = Math.hypot(x1 - x0, y1 - y0);
    const dx = (x1 - x0) / len;
    const dy = (y1 - y0) / len;
    for (let at = 0; at < len; at += dash + gap) {
      const end = Math.min(len, at + dash);
      g.lineBetween((x0 + dx * at) * k, (y0 + dy * at) * k, (x0 + dx * end) * k, (y0 + dy * end) * k);
    }
  };
  edge(r.x, r.y, r.x + r.w, r.y);
  edge(r.x + r.w, r.y, r.x + r.w, r.y + r.h);
  edge(r.x + r.w, r.y + r.h, r.x, r.y + r.h);
  edge(r.x, r.y + r.h, r.x, r.y);
}

/** 以 (cx, cy) 为中心、`size` 为宽的对勾；`scale` 是弹出时的缩放。 */
export function tickMark(
  g: Phaser.GameObjects.Graphics,
  cx: number,
  cy: number,
  size: number,
  k: number,
  color: number,
  alpha: number,
  scale = 1,
): void {
  const s = size * scale;
  const pts = [
    [cx - 0.3 * s, cy + 0.02 * s],
    [cx - 0.08 * s, cy + 0.24 * s],
    [cx + 0.32 * s, cy - 0.22 * s],
  ] as const;
  g.lineStyle(0.2 * s * k, 0x000000, alpha * 0.35);
  g.lineBetween(pts[0][0] * k, pts[0][1] * k, pts[1][0] * k, pts[1][1] * k);
  g.lineBetween(pts[1][0] * k, pts[1][1] * k, pts[2][0] * k, pts[2][1] * k);
  g.lineStyle(0.14 * s * k, color, alpha);
  g.lineBetween(pts[0][0] * k, pts[0][1] * k, pts[1][0] * k, pts[1][1] * k);
  g.lineBetween(pts[1][0] * k, pts[1][1] * k, pts[2][0] * k, pts[2][1] * k);
}
