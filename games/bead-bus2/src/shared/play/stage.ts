// 参考舞台（B2-0009 §2）：参考设备 390×844 上各部件的位置与大小，单位是参考像素。呈现时间线按它算路程（与真实屏幕
// 无关，D2-41），试玩器按它画、按它判命中（乘以渲染倍数）。几何结构按 ERP3（D5 的参考版面）：上方画作，中间一排 6 个
// 车位与车道，下方各列车队，底部道具栏；列与车位同间距、整体居中（D2 `colDock` 的前提）。颜色与形状是占位。

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** 参考设备的逻辑尺寸（CSS 像素）。 */
export const STAGE_SIZE = { width: 390, height: 844 } as const;

/** 车位与列的间距。 */
export const STAGE_PITCH = 60;

const CENTRE_X = STAGE_SIZE.width / 2;
const MARGIN = 16;

/** 顶栏：本关可用车位、已发车数、重来。 */
export const HUD: Rect = { x: MARGIN, y: 8, w: STAGE_SIZE.width - 2 * MARGIN, h: 40 };

/** 画作区（画作按格等比放大、居中）。 */
export const ART: Rect = { x: MARGIN, y: 56, w: STAGE_SIZE.width - 2 * MARGIN, h: 360 };

/** 6 个物理车位（0–4 开局开放，5 号是第六车位）。 */
export const DOCK_RECTS: readonly Rect[] = Array.from({ length: 6 }, (_, d) => ({
  x: CENTRE_X + (d - 2.5) * STAGE_PITCH - 25,
  y: 428,
  w: 50,
  h: 56,
}));

/** 车道：满载的车从这里驶离。 */
export const LANE: Rect = { x: 0, y: 488, w: STAGE_SIZE.width, h: 32 };

/** 一辆车的大小。 */
export const CAR_SIZE = { w: 44, h: 52 } as const;

/** 队列里画出的排数（任选露出 K = 4 排；位置 ≥ 2 平时画成剪影）。 */
export const QUEUE_ROWS = 4;

const ROW_TOP = 532;
const ROW_PITCH = 58;

/** 道具栏：任选、重排、第六车位。 */
export const TOOL_RECTS: readonly Rect[] = [0, 1, 2].map((i) => ({ x: MARGIN + i * 124, y: 772, w: 110, h: 56 }));

/** n 列中第 col 列的中心 x。 */
export const columnX = (col: number, n: number): number => CENTRE_X + (col - (n - 1) / 2) * STAGE_PITCH;

/** 队列位置 p（0 = 队首）的车的上沿 y。 */
export const rowY = (p: number): number => ROW_TOP + p * ROW_PITCH;

/** 队列位置 p 上的车的矩形。 */
export function slotRect(col: number, n: number, p: number): Rect {
  return { x: columnX(col, n) - CAR_SIZE.w / 2, y: rowY(p), w: CAR_SIZE.w, h: CAR_SIZE.h };
}

/** W×H 画作一格的边长。 */
export const cellSize = (W: number, H: number): number => Math.min(ART.w / W, ART.h / H);

/** 画作格 (r, c) 的中心。 */
export function cellCentre(r: number, c: number, W: number, H: number): Point {
  const size = cellSize(W, H);
  return {
    x: ART.x + (ART.w - size * W) / 2 + (c + 0.5) * size,
    y: ART.y + (ART.h - size * H) / 2 + (r + 0.5) * size,
  };
}

export const centreOf = (r: Rect): Point => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

export const contains = (r: Rect, x: number, y: number): boolean =>
  x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
