// 拼豆工坊的道具绘制（程序画，不用位图素材，B2-0018 §8「二创」）：珠子、小人、托盘、蜡封、布帘、连接扣、镊子、熨斗、
// 木框、台灯。只画，不读动画记录；每个函数收一个 Graphics 与「参考像素」坐标——调用方先 `scaleCanvas(k, k)`，所以这里
// 不乘渲染倍数。车相关的函数用「车框中心为原点」的局部坐标（车框 = 版面里的 carSize，约 52×62，托盘在上、小人在下）。
import type Phaser from "phaser";
import type { Rect } from "../../../src/shared/index.ts";
import { dashedRect, lerpColor } from "../learn/draw-util.ts";

export type G = Phaser.GameObjects.Graphics;

/** 配色（暖色木工作台；与 WORKSHOP_THEME.colors 配套，这里是主题里没有的细节色）。 */
export const INK = 0x4a2f1b;
export const INK_CSS = "#4A2F1B";
export const CREAM = 0xfff3dc;
export const CREAM_CSS = "#FFF3DC";
export const PAPER = 0xfff6e3;
export const SKIN = 0xffe7c2;
const SKIN_EDGE = 0xc9a06f;
const HOLE = 0xb07f4a;
const APRON = 0x7a4a2b;
export const PEG = 0xe3cfa6;
export const WOOD_DARK = 0x8a5a33;
export const STEEL = 0xc8cdd3;

export const shade = (color: number, amount: number): number => lerpColor(color, 0x000000, amount);
export const tint = (color: number, amount: number): number => lerpColor(color, 0xffffff, amount);

/** 填充多边形（当前填充样式）。 */
function polygon(g: G, pts: readonly { readonly x: number; readonly y: number }[]): void {
  g.beginPath();
  pts.forEach((p, i) => {
    if (i === 0) g.moveTo(p.x, p.y);
    else g.lineTo(p.x, p.y);
  });
  g.closePath();
  g.fillPath();
}

/** 带变换的一段绘制：以 (x, y) 为原点，先缩放 / 旋转（可分别给横纵缩放，翻牌用）。 */
export function placed(
  g: G,
  x: number,
  y: number,
  tf: { sx?: number; sy?: number; rot?: number },
  draw: () => void,
): void {
  g.save();
  g.translateCanvas(x, y);
  if (tf.rot !== undefined && tf.rot !== 0) g.rotateCanvas(tf.rot);
  const sx = tf.sx ?? 1;
  const sy = tf.sy ?? 1;
  if (sx !== 1 || sy !== 1) g.scaleCanvas(sx, sy);
  draw();
  g.restore();
}

// ---- 珠子 -----------------------------------------------------------------------------------------------------------

/** 一颗带中心孔的圆形拼豆（孔里露出钉子的颜色）。`detail` 为真时多画一圈深边与高光（格子够大才有意义）。 */
export function beadDisc(g: G, x: number, y: number, r: number, color: number, detail: boolean, alpha = 1): void {
  if (detail) {
    g.fillStyle(shade(color, 0.24), alpha).fillCircle(x, y, r);
    g.fillStyle(color, alpha).fillCircle(x, y, r * 0.86);
    g.fillStyle(tint(color, 0.5), alpha * 0.9).fillCircle(x - r * 0.3, y - r * 0.32, r * 0.2);
  } else g.fillStyle(color, alpha).fillCircle(x, y, r);
  g.fillStyle(PEG, alpha).fillCircle(x, y, r * 0.28);
}

// ---- 小人 -----------------------------------------------------------------------------------------------------------

export interface PersonPose {
  /** 绕脚底的倾斜（弧度）：拒绝时摇身体。 */
  readonly rot: number;
  /** 行走相位（弧度）；null 是站着。 */
  readonly step: number | null;
  /** 剪影颜色；null 是正常着色。 */
  readonly ghost: number | null;
  /** 双手的位置：托盘此刻的上抬量（参考像素，向上为正）。 */
  readonly handsUp: number;
}

/** 无五官的珠子小人：圆圆的珠子脑袋（中心孔）、围裙身体、两只手扶着上方的托盘。 */
export function person(g: G, pose: PersonPose): void {
  const ghost = pose.ghost;
  const skin = ghost ?? SKIN;
  g.save();
  g.translateCanvas(0, 32);
  if (pose.rot !== 0) g.rotateCanvas(pose.rot);
  g.translateCanvas(0, -32);
  const stride = pose.step === null ? 0 : Math.sin(pose.step) * 2.4;
  g.fillStyle(ghost ?? 0x5a3a22, 1)
    .fillEllipse(-4.5 + stride, 33, 8, 4.4)
    .fillEllipse(4.5 - stride, 33, 8, 4.4);
  g.fillStyle(ghost ?? APRON, 1).fillRoundedRect(-9, 21, 18, 12, 5);
  const hy = 7 - pose.handsUp;
  g.lineStyle(3.4, skin, 1);
  g.lineBetween(-7.5, 24, -17.5, hy);
  g.lineBetween(7.5, 24, 17.5, hy);
  g.fillStyle(skin, 1).fillCircle(-17.5, hy, 3.4).fillCircle(17.5, hy, 3.4);
  g.fillStyle(ghost ?? SKIN_EDGE, 1).fillCircle(0, 15, 8.6);
  g.fillStyle(skin, 1).fillCircle(0, 15, 7.4);
  if (ghost === null) g.fillStyle(HOLE, 1).fillCircle(0, 15, 2.5);
  g.restore();
}

// ---- 托盘 -----------------------------------------------------------------------------------------------------------

export interface TrayStyle {
  readonly face: "front" | "back" | "ghost";
  /** 托盘颜色（正面是车颜色，背面是牌背色，剪影是淡影色）。 */
  readonly color: number;
  /** 数字牌（座位 / 剩余）。 */
  readonly tag: boolean;
  /** 托盘上的珠子位：座位数与已上车数；null 不画。 */
  readonly dots: { readonly seats: number; readonly boarded: number } | null;
  /** 盖子盖住的比例 0..1 与开盖时翘起的小边 0..1。 */
  readonly lid: number;
  readonly tab: number;
  /** 蜡封的颜色；null 是没封。 */
  readonly wax: number | null;
}

/** 托盘（含数字牌底、珠子位、盖子）。数字本身是文字，由画家按 `TAG_CENTRE` 叠上去。 */
export function tray(g: G, s: TrayStyle): void {
  const ghost = s.face === "ghost";
  g.fillStyle(shade(s.color, ghost ? 0.12 : 0.3), 1)
    .fillRoundedRect(-27, -19, 5, 10, 2.5)
    .fillRoundedRect(22, -19, 5, 10, 2.5)
    .fillRoundedRect(-24, -31, 48, 37, 7);
  g.fillStyle(s.color, 1).fillRoundedRect(-21.5, -28.5, 43, 32, 5);
  if (ghost) return;
  g.fillStyle(0x000000, 0.1).fillRoundedRect(-21.5, -6, 43, 9.5, { tl: 0, tr: 0, bl: 5, br: 5 });
  if (s.face === "back") {
    dashedRect(g, { x: -17, y: -24.5, w: 34, h: 24 }, 1, tint(s.color, 0.55), 0.85, 1.4, 3, 3);
    return;
  }
  if (s.dots !== null && s.dots.seats <= 10) {
    const gap = Math.min(6, 36 / s.dots.seats);
    const x0 = (-(s.dots.seats - 1) * gap) / 2;
    for (let i = 0; i < s.dots.seats; i++) {
      const x = x0 + i * gap;
      if (i < s.dots.boarded) g.fillStyle(PAPER, 1).fillCircle(x, -24.5, 2.5);
      else g.fillStyle(shade(s.color, 0.28), 1).fillCircle(x, -24.5, 2.1);
    }
  }
  if (s.wax !== null) g.fillStyle(s.wax, 0.26).fillRoundedRect(-21.5, -28.5, 43, 32, 5);
  if (s.tag) {
    g.fillStyle(PAPER, 1).fillRoundedRect(-14, -18, 28, 16, 5);
    g.lineStyle(1.4, shade(s.color, 0.35), 1).strokeRoundedRect(-14, -18, 28, 16, 5);
  }
  if (s.lid > 0) {
    const h = 32 * s.lid;
    g.fillStyle(PAPER, 0.72).fillRoundedRect(-21.5, -28.5, 43, h, 5);
    g.lineStyle(1.5, tint(s.color, 0.5), 1).strokeRoundedRect(-21.5, -28.5, 43, h, 5);
    if (s.lid > 0.6) g.lineStyle(1.6, 0xffffff, 0.7).lineBetween(-15, -22, -6, -10).lineBetween(-8, -24, 3, -10);
  } else if (s.tab > 0) {
    g.fillStyle(PAPER, 0.92).fillRoundedRect(-21, -31 - 5 * s.tab, 42, 4.5 * s.tab + 0.5, 2);
  }
}

/** 数字牌中心（车框局部坐标，托盘不抬时）。 */
export const TAG_CENTRE = { x: 0, y: -10 } as const;
/** 蜡封中心与半径。 */
export const SEAL = { x: 16, y: -23, r: 10.5 } as const;

/** 车框（图形与命中区）里的整个形象：托盘在上、小人在下。`up` 是托盘抬起量（参考像素）。 */
export function figure(g: G, style: TrayStyle, pose: PersonPose, up: number, flip = 1): void {
  g.save();
  g.translateCanvas(0, -up);
  if (flip !== 1) g.scaleCanvas(flip, 1);
  tray(g, style);
  g.restore();
  person(g, { ...pose, handsUp: up });
}

// ---- 蜡封 -----------------------------------------------------------------------------------------------------------

const CRACKS: readonly (readonly [number, number])[] = [
  [0.4, 1.0],
  [2.5, 0.9],
  [4.4, 1.0],
];

/** 蜡印：不规则的蜡团 + 压纹圈 + 高光；`cracks` 是裂纹档位（0..3）。 */
export function waxSeal(g: G, cx: number, cy: number, r: number, color: number, cracks: number, alpha = 1): void {
  const pts = Array.from({ length: 14 }, (_, i) => {
    const a = (i / 14) * Math.PI * 2;
    const rr = r * (1 + 0.09 * Math.sin(i * 2.7) + 0.05 * Math.cos(i * 1.3));
    return { x: cx + Math.cos(a) * rr, y: cy + Math.sin(a) * rr };
  });
  g.fillStyle(0x000000, 0.2 * alpha).fillCircle(cx + 1, cy + 1.5, r);
  g.fillStyle(shade(color, 0.2), alpha);
  polygon(g, pts);
  g.fillStyle(color, alpha).fillCircle(cx, cy, r * 0.88);
  g.lineStyle(1.2, tint(color, 0.35), alpha).strokeCircle(cx, cy, r * 0.66);
  g.fillStyle(tint(color, 0.5), alpha * 0.7).fillCircle(cx - r * 0.38, cy - r * 0.4, r * 0.16);
  g.lineStyle(1.5, 0x2b0d10, alpha);
  for (const [angle, len] of CRACKS.slice(0, cracks)) {
    const mid = { x: cx + Math.cos(angle) * r * 0.45, y: cy + Math.sin(angle) * r * 0.45 };
    g.lineBetween(cx, cy, mid.x + Math.sin(angle) * 1.8, mid.y - Math.cos(angle) * 1.8);
    g.lineBetween(
      mid.x + Math.sin(angle) * 1.8,
      mid.y - Math.cos(angle) * 1.8,
      cx + Math.cos(angle) * r * len,
      cy + Math.sin(angle) * r * len,
    );
  }
}

/** 蜡印崩落（t = 0..1）：蜡印先裂成三道缝、胀大并淡出，碎块向外飞、变小、淡出。 */
export function waxChips(g: G, cx: number, cy: number, color: number, t: number): void {
  if (t < 0.35) waxSeal(g, cx, cy, SEAL.r * (1 + t * 0.9), color, 3, 1 - t / 0.35);
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + 0.3;
    const d = 6 + t * (20 + (i % 3) * 7);
    const x = cx + Math.cos(a) * d;
    const y = cy + Math.sin(a) * d + t * t * 14;
    const s = (7 - (i % 3) * 1.6) * (1 - t * 0.4);
    placed(g, x, y, { rot: a + t * 4 }, () => {
      g.fillStyle(shade(color, 0.25), 1 - t).fillRect(-s / 2 - 0.8, -s / 2 - 0.8, s + 1.6, s + 1.6);
      g.fillStyle(color, 1 - t).fillRect(-s / 2, -s / 2, s, s);
    });
  }
}

// ---- 布帘 -----------------------------------------------------------------------------------------------------------

/** 布帘（隧道）：挂杆 + 两片褶皱布，`open` 0..1 是向两边拉开的程度；box 是车框局部坐标。 */
export function curtain(g: G, box: Rect, open: number, color: number): void {
  const half = box.w / 2;
  const w = half * (1 - open);
  const fold = (x: number, width: number): void => {
    if (width <= 0.5) return;
    g.fillStyle(color, 1).fillRoundedRect(x, box.y, width, box.h, 4);
    g.fillStyle(shade(color, 0.22), 0.55);
    for (let fx = 5; fx < width; fx += 9) g.fillRect(x + fx, box.y + 3, 2.6, box.h - 6);
    g.fillStyle(tint(color, 0.3), 0.5).fillRect(x + 1.5, box.y + box.h - 5, Math.max(0, width - 3), 3);
  };
  fold(box.x, w);
  fold(box.x + box.w - w, w);
  g.fillStyle(WOOD_DARK, 1).fillRoundedRect(box.x - 3, box.y - 3, box.w + 6, 5, 2.5);
  g.fillStyle(shade(WOOD_DARK, 0.25), 1)
    .fillCircle(box.x - 3, box.y - 0.5, 3.2)
    .fillCircle(box.x + box.w + 3, box.y - 0.5, 3.2);
}

/** 挂在布帘上的数字牌底（文字另画）。 */
export function hangingTag(g: G, cx: number, cy: number): void {
  g.lineStyle(1.2, INK, 0.7).lineBetween(cx, cy - 15, cx, cy - 9);
  g.fillStyle(PAPER, 1).fillRoundedRect(cx - 14, cy - 10, 28, 20, 5);
  g.lineStyle(1.5, INK, 0.8).strokeRoundedRect(cx - 14, cy - 10, 28, 20, 5);
  g.fillStyle(PEG, 1).fillCircle(cx, cy - 8, 1.6);
}

// ---- 连接扣 ---------------------------------------------------------------------------------------------------------

/** 双车的连接扣：两条细绳 + 中间一枚扣；`amount` 0 灰扣 → 1 亮扣。 */
export function clasp(
  g: G,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  amount: number,
  grey: number,
  lit: number,
): void {
  const color = lerpColor(grey, lit, amount);
  g.lineStyle(5, shade(color, 0.3), 1).lineBetween(x1, y1, x2, y2);
  g.lineStyle(3, color, 1).lineBetween(x1, y1, x2, y2);
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  placed(g, mx, my, { rot: Math.atan2(y2 - y1, x2 - x1) }, () => {
    g.fillStyle(shade(color, 0.35), 1).fillRoundedRect(-11, -8, 22, 16, 4.5);
    g.fillStyle(color, 1).fillRoundedRect(-9.2, -6.2, 18.4, 12.4, 3.5);
    g.fillStyle(shade(color, 0.4), 1).fillRoundedRect(-3.5, -3, 7, 6, 2);
    g.fillStyle(0xffffff, 0.2 + 0.4 * amount).fillRect(-7.5, -5.4, 6, 1.8);
  });
}

// ---- 镊子 -----------------------------------------------------------------------------------------------------------

/** 镊子：两片细臂在尖端合拢，顶端握柄。 */
export function tweezers(g: G, cx: number, cy: number, size: number, color: number): void {
  const s = size / 22;
  placed(g, cx, cy, { sx: s, sy: s }, () => {
    for (const [w, c] of [
      [4.6, INK],
      [2.4, color],
    ] as const) {
      g.lineStyle(w, c, 1);
      g.lineBetween(-5.5, -9, -0.8, 9).lineBetween(5.5, -9, 0.8, 9);
    }
    g.fillStyle(INK, 1).fillRoundedRect(-7.5, -13, 15, 6, 2.5);
    g.fillStyle(color, 1).fillRoundedRect(-6.5, -12, 13, 4, 2);
  });
}

/** 换位图标：两颗珠子互换位置的弧形箭头。 */
export function swapIcon(g: G, cx: number, cy: number, color: number): void {
  g.fillStyle(color, 1)
    .fillCircle(cx - 8, cy + 1, 3.6)
    .fillCircle(cx + 8, cy + 1, 3.6);
  g.fillStyle(PEG, 1)
    .fillCircle(cx - 8, cy + 1, 1.1)
    .fillCircle(cx + 8, cy + 1, 1.1);
  g.lineStyle(2, color, 1);
  g.lineBetween(cx - 7, cy - 4, cx - 3, cy - 8)
    .lineBetween(cx - 3, cy - 8, cx + 3, cy - 8)
    .lineBetween(cx + 3, cy - 8, cx + 7, cy - 4);
  g.lineBetween(cx + 7, cy + 6, cx + 3, cy + 10)
    .lineBetween(cx + 3, cy + 10, cx - 3, cy + 10)
    .lineBetween(cx - 3, cy + 10, cx - 7, cy + 6);
  g.fillStyle(color, 1)
    .fillTriangle(cx + 9.5, cy - 6, cx + 4.5, cy - 4.5, cx + 8.5, cy - 1)
    .fillTriangle(cx - 9.5, cy + 8, cx - 4.5, cy + 6.5, cx - 8.5, cy + 3);
}

// ---- 熨斗、木框、台灯 -------------------------------------------------------------------------------------------------

/** 熨斗（朝右）：钢底板 + 红把手 + 蒸汽孔；`heat` 是底边的暖光。 */
export function iron(g: G, cx: number, cy: number, scale = 1): void {
  placed(g, cx, cy, { sx: scale, sy: scale }, () => {
    g.fillStyle(0x000000, 0.2).fillEllipse(0, 14, 78, 8);
    g.lineStyle(5, 0xd9534f, 1).strokeRoundedRect(-24, -22, 32, 15, 6);
    const body = [
      { x: -32, y: 11 },
      { x: -32, y: -5 },
      { x: 4, y: -8 },
      { x: 24, y: 1 },
      { x: 36, y: 11 },
    ];
    g.fillStyle(INK, 1);
    polygon(
      g,
      body.map((p) => ({ x: p.x * 1.06, y: p.y * 1.1 - 0.5 })),
    );
    g.fillStyle(STEEL, 1);
    polygon(g, body);
    g.fillStyle(0xffffff, 0.45).fillRect(-28, -3, 36, 2.5);
    g.fillStyle(0x6b7280, 1);
    for (const x of [-18, -8, 2, 12]) g.fillCircle(x, 3.5, 1.6);
    g.lineStyle(2.2, 0xff8a3d, 0.9).lineBetween(-31, 11, 35, 11);
  });
}

/** 木框的四条边（`inner` 是画框里面的开口）。 */
export function woodFrame(g: G, inner: Rect, t: number): void {
  const o = { x: inner.x - t, y: inner.y - t, w: inner.w + 2 * t, h: inner.h + 2 * t };
  const base = 0x8a5428;
  // 阴影只落在边条后面（画框里面是画，不能被压暗）。
  g.fillStyle(0x000000, 0.22);
  g.fillRect(o.x + 3, o.y + 6, o.w, t)
    .fillRect(o.x + 3, o.y + o.h - t + 6, o.w, t)
    .fillRect(o.x + 3, o.y + 6, t, o.h)
    .fillRect(o.x + o.w - t + 3, o.y + 6, t, o.h);
  g.fillStyle(base, 1);
  g.fillRect(o.x, o.y, o.w, t)
    .fillRect(o.x, o.y + o.h - t, o.w, t)
    .fillRect(o.x, o.y, t, o.h)
    .fillRect(o.x + o.w - t, o.y, t, o.h);
  g.lineStyle(1.6, 0x5f3a1b, 1);
  g.lineBetween(o.x, o.y, inner.x, inner.y).lineBetween(o.x + o.w, o.y, inner.x + inner.w, inner.y);
  g.lineBetween(o.x, o.y + o.h, inner.x, inner.y + inner.h).lineBetween(
    o.x + o.w,
    o.y + o.h,
    inner.x + inner.w,
    inner.y + inner.h,
  );
  g.lineStyle(2, 0xc58a52, 0.9)
    .lineBetween(o.x + 1, o.y + 1, o.x + o.w - 1, o.y + 1)
    .lineBetween(o.x + 1, o.y + 1, o.x + 1, o.y + o.h - 1);
  g.lineStyle(2, 0x5f3a1b, 1).strokeRect(inner.x, inner.y, inner.w, inner.h);
  g.lineStyle(1.4, 0x5f3a1b, 1).strokeRect(o.x, o.y, o.w, o.h);
}

/** 台灯（吊灯）：`on` 0..1，亮时暖黄带光晕，暗下时灰。 */
export function lamp(g: G, cx: number, cy: number, on: number): void {
  if (on > 0.02) g.fillStyle(0xffd27a, 0.3 * on).fillCircle(cx, cy + 3, 12);
  g.lineStyle(1.2, CREAM, 0.8).lineBetween(cx, cy - 12, cx, cy - 7);
  g.fillStyle(0x3f7d5a, 1);
  polygon(g, [
    { x: cx - 9, y: cy - 0.5 },
    { x: cx + 9, y: cy - 0.5 },
    { x: cx + 4.5, y: cy - 8 },
    { x: cx - 4.5, y: cy - 8 },
  ]);
  g.fillStyle(lerpColor(0x8d8479, 0xffe08a, on), 1).fillCircle(cx, cy + 3, 3.6);
}
