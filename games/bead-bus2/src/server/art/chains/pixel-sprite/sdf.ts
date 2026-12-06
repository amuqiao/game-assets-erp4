// 二维有向距离场图元（Inigo Quilez「2D distance functions」与「smooth minimum」两文的公式移植）：距离为负即在形内。
// 椭圆用缩放圆的近似（只用于判内外与估梯度，像素画尺度下与精确解看不出差别）。
export type Sdf = (x: number, y: number) => number;

export const circle =
  (cx: number, cy: number, r: number): Sdf =>
  (x, y) =>
    Math.hypot(x - cx, y - cy) - r;

/** 近似椭圆：`(|p/ab| - 1) · min(a, b)`。 */
export const ellipse =
  (cx: number, cy: number, a: number, b: number): Sdf =>
  (x, y) =>
    (Math.hypot((x - cx) / a, (y - cy) / b) - 1) * Math.min(a, b);

/** 圆角矩形（sdRoundedBox，四角同半径）：半宽 `hw`、半高 `hh`。 */
export const roundedBox =
  (cx: number, cy: number, hw: number, hh: number, r: number): Sdf =>
  (x, y) => {
    const qx = Math.abs(x - cx) - hw + r;
    const qy = Math.abs(y - cy) - hh + r;
    return Math.min(Math.max(qx, qy), 0) + Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - r;
  };

/** 胶囊（sdSegment 减半径）。 */
export const capsule =
  (ax: number, ay: number, bx: number, by: number, r: number): Sdf =>
  (x, y) => {
    const pax = x - ax;
    const pay = y - ay;
    const bax = bx - ax;
    const bay = by - ay;
    const h = Math.min(1, Math.max(0, (pax * bax + pay * bay) / (bax * bax + bay * bay)));
    return Math.hypot(pax - bax * h, pay - bay * h) - r;
  };

/** 三角形（sdTriangle），再减 `round` 成圆角（opRound）。 */
export const triangle = (p: readonly [number, number][], round = 0): Sdf => {
  const [p0, p1, p2] = p as [[number, number], [number, number], [number, number]];
  const e = [
    [p1[0] - p0[0], p1[1] - p0[1]],
    [p2[0] - p1[0], p2[1] - p1[1]],
    [p0[0] - p2[0], p0[1] - p2[1]],
  ] as const;
  const s = Math.sign(e[0][0] * e[2][1] - e[0][1] * e[2][0]);
  return (x, y) => {
    let best = Number.POSITIVE_INFINITY;
    let side = Number.POSITIVE_INFINITY;
    for (let i = 0; i < 3; i++) {
      const [ex, ey] = e[i] as readonly [number, number];
      const [px, py] = p[i] as [number, number];
      const vx = x - px;
      const vy = y - py;
      const h = Math.min(1, Math.max(0, (vx * ex + vy * ey) / (ex * ex + ey * ey)));
      best = Math.min(best, (vx - ex * h) ** 2 + (vy - ey * h) ** 2);
      side = Math.min(side, s * (vx * ey - vy * ex));
    }
    return -Math.sqrt(best) * Math.sign(side) - round;
  };
};

/** 心形（sdHeart，单位心形缩放 `size`、尖朝下，原点在心尖上方 `size`）。 */
export const heart =
  (cx: number, cy: number, size: number): Sdf =>
  (x, y) => {
    const px = Math.abs(x - cx) / size;
    const py = (cy - y) / size + 0.5;
    const dot2 = (a: number, b: number) => a * a + b * b;
    if (py + px > 1) return (Math.sqrt(dot2(px - 0.25, py - 0.75)) - Math.SQRT2 / 4) * size;
    const m = 0.5 * Math.max(px + py, 0);
    return Math.sqrt(Math.min(dot2(px, py - 1), dot2(px - m, py - m))) * Math.sign(px - py) * size;
  };

export const union =
  (...parts: Sdf[]): Sdf =>
  (x, y) =>
    Math.min(...parts.map((f) => f(x, y)));

/** 平滑并（二次多项式 smin，k 归一到融合带宽度）。 */
export const smoothUnion =
  (k: number, a: Sdf, b: Sdf): Sdf =>
  (x, y) => {
    const da = a(x, y);
    const db = b(x, y);
    const k4 = k * 4;
    const h = Math.max(k4 - Math.abs(da - db), 0) / k4;
    return Math.min(da, db) - h * h * k4 * 0.25;
  };

/** 中心差分梯度（单位向量）；平坦处给 (0, 0)。 */
export function gradient(f: Sdf, x: number, y: number): [number, number] {
  const e = 0.35;
  const gx = f(x + e, y) - f(x - e, y);
  const gy = f(x, y + e) - f(x, y - e);
  const n = Math.hypot(gx, gy);
  return n < 1e-9 ? [0, 0] : [gx / n, gy / n];
}
