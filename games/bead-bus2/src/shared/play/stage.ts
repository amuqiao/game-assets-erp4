// 参考舞台（B2-0009 §2、B2-0018 §6）：参考设备 390×844 上各部件的位置与大小，单位是参考像素。呈现时间线按版面算路程
// （与真实屏幕无关，D2-41），试玩器按它画、按它判命中（乘以渲染倍数）。版面是可注入的数据 `StageLayout`：`DEFAULT_LAYOUT`
// 是关卡试玩的现值（几何结构按 ERP3 的 D5 参考版面：上方画作，中间一排 6 个车位与车道，下方各列车队，底部道具栏；列与
// 车位同间距、整体居中，D2 `colDock` 的前提），`LEARN_LAYOUT` 是学习版的初值。颜色与形状是占位。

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

/** 舞台版面：presenter 读路程几何，视图读全部。 */
export interface StageLayout {
  /** 画作区（画作按格等比放大、居中）。 */
  readonly art: Rect;
  /** 顶栏：本关可用车位、已发车数、重来。 */
  readonly hud: Rect;
  /** 车道：满载的车从这里驶离。 */
  readonly lane: Rect;
  /** 6 个物理车位（0–4 开局开放，5 号是第六车位）。 */
  readonly docks: readonly Rect[];
  /** 一辆车的大小。 */
  readonly carSize: { readonly w: number; readonly h: number };
  /** n 列（1–6）：第 col 列中心 = centreX + (col − (n − 1) / 2) × pitch。 */
  readonly columns: { readonly centreX: number; readonly pitch: number };
  /** 队列里画出的排数 `shown`（任选露出 K = 4 排；位置 ≥ 2 平时画成剪影）、首排上沿 `top`、排距 `pitch`。 */
  readonly rows: { readonly top: number; readonly pitch: number; readonly shown: number };
  /** 道具栏：任选、重排、第六车位。 */
  readonly tools: readonly Rect[];
  /** 任选模式整体上移量（参考像素，只给视图用）。 */
  readonly pickShift: number;
}

/** 参考设备的逻辑尺寸（CSS 像素）。 */
export const STAGE_SIZE = { width: 390, height: 844 } as const;

const MARGIN = 16;
const DEFAULT_PITCH = 60;
const DEFAULT_CENTRE_X = STAGE_SIZE.width / 2;

/** 关卡试玩的版面（B2-0009 §2 的现值）。 */
export const DEFAULT_LAYOUT: StageLayout = {
  art: { x: MARGIN, y: 56, w: STAGE_SIZE.width - 2 * MARGIN, h: 360 },
  hud: { x: MARGIN, y: 8, w: STAGE_SIZE.width - 2 * MARGIN, h: 40 },
  lane: { x: 0, y: 488, w: STAGE_SIZE.width, h: 32 },
  docks: Array.from({ length: 6 }, (_, d) => ({
    x: DEFAULT_CENTRE_X + (d - 2.5) * DEFAULT_PITCH - 25,
    y: 428,
    w: 50,
    h: 56,
  })),
  carSize: { w: 44, h: 52 },
  columns: { centreX: DEFAULT_CENTRE_X, pitch: DEFAULT_PITCH },
  rows: { top: 532, pitch: 58, shown: 4 },
  tools: [0, 1, 2].map((i) => ({ x: MARGIN + i * 124, y: 772, w: 110, h: 56 })),
  // 现有试玩器不做任选上移。
  pickShift: 0,
};

/** 学习版的版面（B2-0018 §6，量自竞品录屏，参考像素）。车位与列不对齐，车会走斜线。 */
export const LEARN_LAYOUT: StageLayout = {
  art: { x: 21, y: 59, w: 346, h: 405 },
  hud: { x: MARGIN, y: 8, w: STAGE_SIZE.width - 2 * MARGIN, h: 40 },
  lane: { x: 0, y: 596, w: STAGE_SIZE.width, h: 32 },
  // 车位中心 x ≈ 35 / 98 / 160 / 222 / 285 / 351，y 约 553，宽 51，高 58。
  docks: [10, 73, 135, 197, 260, 326].map((x) => ({ x, y: 524, w: 51, h: 58 })),
  carSize: { w: 52, h: 62 },
  columns: { centreX: STAGE_SIZE.width / 2, pitch: 65 },
  rows: { top: 646, pitch: 72, shown: 4 },
  tools: [0, 1, 2].map((i) => ({ x: MARGIN + i * 124, y: 768, w: 110, h: 76 })),
  pickShift: 114,
};

/** n 列中第 col 列的中心 x。 */
export const columnX = (layout: StageLayout, col: number, n: number): number =>
  layout.columns.centreX + (col - (n - 1) / 2) * layout.columns.pitch;

/** 队列位置 p（0 = 队首）的车的上沿 y。 */
export const rowY = (layout: StageLayout, p: number): number => layout.rows.top + p * layout.rows.pitch;

/** 队列位置 p 上的车的矩形。 */
export function slotRect(layout: StageLayout, col: number, n: number, p: number): Rect {
  return {
    x: columnX(layout, col, n) - layout.carSize.w / 2,
    y: rowY(layout, p),
    w: layout.carSize.w,
    h: layout.carSize.h,
  };
}

/** W×H 画作一格的边长。 */
export const cellSize = (layout: StageLayout, W: number, H: number): number =>
  Math.min(layout.art.w / W, layout.art.h / H);

/** 画作格 (r, c) 的中心。 */
export function cellCentre(layout: StageLayout, r: number, c: number, W: number, H: number): Point {
  const size = cellSize(layout, W, H);
  const art = layout.art;
  return {
    x: art.x + (art.w - size * W) / 2 + (c + 0.5) * size,
    y: art.y + (art.h - size * H) / 2 + (r + 0.5) * size,
  };
}

export const centreOf = (r: Rect): Point => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

export const contains = (r: Rect, x: number, y: number): boolean =>
  x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
