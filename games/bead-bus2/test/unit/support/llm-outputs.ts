// 文本模型链路（B2-0016 §7）的替身输出：手写的图元清单与 19×26 主体网格（不是竞品数据），单元与 Job 接入测试共用。

export const BACKGROUND = {
  ground: "stripes",
  ground_colors: ["t", "x"],
  ground_scale: 4,
  scatter: "confetti",
  scatter_colors: ["o", "d"],
  scatter_spacing: 3,
} as const;

/** 一份合格的清单：橘猫的头、身、两只眼。 */
export const CAT = {
  plan: "head and body",
  title: "橘猫",
  background: BACKGROUND,
  shapes: [
    { type: "ellipse", cx: 19, cy: 38, rx: 11, ry: 10, fill: "n", outline: true, layer: 1 },
    { type: "ellipse", cx: 19, cy: 22, rx: 13, ry: 10, fill: "n", outline: true, layer: 2 },
    {
      type: "polygon",
      points: [
        { x: 8, y: 16 },
        { x: 11, y: 5 },
        { x: 16, y: 13 },
      ],
      fill: "n",
      outline: true,
      layer: 1,
    },
    { type: "ellipse", cx: 14, cy: 22, rx: 1.3, ry: 1.8, fill: "a", outline: false, layer: 3 },
    { type: "ellipse", cx: 24, cy: 22, rx: 1.3, ry: 1.8, fill: "a", outline: false, layer: 3 },
    { type: "line", x1: 17, y1: 26, x2: 21, y2: 26, width: 1, fill: "a", outline: false, layer: 3 },
  ],
};

const GRID_BACKGROUND = {
  ground: "checks",
  ground_colors: ["t", "x"],
  ground_scale: 4,
  scatter: "stars",
  scatter_colors: ["o"],
  scatter_spacing: 3,
} as const;

/** 19×26 的手写主体：一个带眼睛的橙色圆块。 */
export const BLOB = Array.from({ length: 26 }, (_, y) =>
  Array.from({ length: 19 }, (_, x) => {
    const inside = (x - 9) ** 2 / 64 + (y - 13) ** 2 / 100 <= 1;
    if (!inside) return ".";
    return y === 11 && (x === 6 || x === 12) ? "a" : "n";
  }).join(""),
);
export const OUT = { plan: "a round blob", title: "圆团", background: GRID_BACKGROUND, rows: BLOB };
