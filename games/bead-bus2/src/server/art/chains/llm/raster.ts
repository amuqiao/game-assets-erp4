// 图元栅格化（B2-0016 §7「模型画矢量」）：把模型给的图元（椭圆、圆角矩形、多边形、线段）按格心采样画进 W×H 网格。
// 规则照通行的非抗锯齿栅格化：格 (x, y) 占 [x, x+1)×[y, y+1)，格心 (x+0.5, y+0.5) 落在图形内即涂（Direct3D / OpenGL 的
// 像素中心规则）；多边形用 SVG 默认的 nonzero 填充规则，按 Dan Sunday 的绕数算法、边按「上闭下开」计穿越，格心恰在
// 水平边上不重复计；线段是圆头粗线（SVG stroke-linecap: round），格心到线段距离 ≤ 半宽即涂。
// 图形太小、一个格心也没盖住时涂它的锚点所在格（保底一格），否则 1 格的眼睛会整个消失。纯函数、确定。

export interface Point {
  readonly x: number;
  readonly y: number;
}

interface Painted {
  /** 填充色（调色板键）；线段即线色。 */
  readonly fill: string;
  /** 是否给这个图元与它压住的部件之间画描边。 */
  readonly outline: boolean;
  /** 图层：小的先画，同层按清单顺序。 */
  readonly layer: number;
}

export type Shape = Painted &
  (
    | { readonly type: "ellipse"; readonly cx: number; readonly cy: number; readonly rx: number; readonly ry: number }
    | {
        readonly type: "rect";
        readonly x: number;
        readonly y: number;
        readonly w: number;
        readonly h: number;
        readonly radius: number;
      }
    | { readonly type: "polygon"; readonly points: readonly Point[] }
    | {
        readonly type: "line";
        readonly x1: number;
        readonly y1: number;
        readonly x2: number;
        readonly y2: number;
        readonly width: number;
      }
  );

/** 点 (px, py) 的绕数（nonzero 规则下非 0 即在内）。 */
export function windingNumber(points: readonly Point[], px: number, py: number): number {
  let wn = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i] as Point;
    const b = points[(i + 1) % points.length] as Point;
    const side = (b.x - a.x) * (py - a.y) - (px - a.x) * (b.y - a.y);
    if (a.y <= py) {
      if (b.y > py && side > 0) wn += 1;
    } else if (b.y <= py && side < 0) wn -= 1;
  }
  return wn;
}

const segmentDistance = (px: number, py: number, x1: number, y1: number, x2: number, y2: number) => {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
};

/** 采样点 (px, py) 是否在图形内。 */
export function covers(shape: Shape, px: number, py: number): boolean {
  switch (shape.type) {
    case "ellipse": {
      if (shape.rx <= 0 || shape.ry <= 0) return false;
      const u = (px - shape.cx) / shape.rx;
      const v = (py - shape.cy) / shape.ry;
      return u * u + v * v <= 1;
    }
    case "rect": {
      const { x, y, w, h } = shape;
      if (w <= 0 || h <= 0 || px < x || px >= x + w || py < y || py >= y + h) return false;
      const r = Math.max(0, Math.min(shape.radius, w / 2, h / 2));
      const nx = Math.max(x + r, Math.min(px, x + w - r));
      const ny = Math.max(y + r, Math.min(py, y + h - r));
      return Math.hypot(px - nx, py - ny) <= r;
    }
    case "polygon":
      return shape.points.length >= 3 && windingNumber(shape.points, px, py) !== 0;
    case "line":
      return segmentDistance(px, py, shape.x1, shape.y1, shape.x2, shape.y2) <= shape.width / 2;
  }
}

/** 保底一格的锚点：椭圆的心、矩形的中心、多边形顶点的平均、线段的中点。 */
export function anchorOf(shape: Shape): Point {
  switch (shape.type) {
    case "ellipse":
      return { x: shape.cx, y: shape.cy };
    case "rect":
      return { x: shape.x + shape.w / 2, y: shape.y + shape.h / 2 };
    case "polygon":
      return {
        x: shape.points.reduce((s, p) => s + p.x, 0) / Math.max(1, shape.points.length),
        y: shape.points.reduce((s, p) => s + p.y, 0) / Math.max(1, shape.points.length),
      };
    case "line":
      return { x: (shape.x1 + shape.x2) / 2, y: (shape.y1 + shape.y2) / 2 };
  }
}

/** 一个图形盖住的格（1 = 盖住），按格心采样；一个也没盖住且锚点在画布内时只涂锚点格。 */
export function shapeMask(shape: Shape, width: number, height: number): Uint8Array {
  const mask = new Uint8Array(width * height);
  let any = false;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (covers(shape, x + 0.5, y + 0.5)) {
        mask[y * width + x] = 1;
        any = true;
      }
  if (!any) {
    const { x, y } = anchorOf(shape);
    const cx = Math.floor(x);
    const cy = Math.floor(y);
    if (cx >= 0 && cx < width && cy >= 0 && cy < height) mask[cy * width + cx] = 1;
  }
  return mask;
}

/** 绘制顺序：按图层升序，同层保持清单顺序（稳定排序）。返回图元下标。 */
export const drawOrder = (shapes: readonly Shape[]): number[] =>
  shapes.map((_, i) => i).sort((a, b) => (shapes[a] as Shape).layer - (shapes[b] as Shape).layer || a - b);

/**
 * 按图层画出归属图：每格是最后盖住它的图元在绘制顺序里的名次（0 起），没有图元为 -1。
 */
export function ownerMap(shapes: readonly Shape[], width: number, height: number): Int16Array {
  const owner = new Int16Array(width * height).fill(-1);
  drawOrder(shapes).forEach((index, rank) => {
    const mask = shapeMask(shapes[index] as Shape, width, height);
    for (let i = 0; i < mask.length; i++) if (mask[i] === 1) owner[i] = rank;
  });
  return owner;
}
