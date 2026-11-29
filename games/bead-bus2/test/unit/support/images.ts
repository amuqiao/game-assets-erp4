// 画作管线的夹具图（B2-0005 后果节、B2-0011 §4）：在纯色背景上用整数几何画主体，编码成 PNG。三张设计夹具——品红底
// 白色雪人、带镂空的甜甜圈、含近背景色（粉紫）的主体——以及与假供应商 `fake-multi` 同构的多色扇形圆。
import { encodePng } from "@erp4/sdk/png";

export type Rgb = readonly [number, number, number];
type Painter = (x: number, y: number) => Rgb | null;

export const MAGENTA: Rgb = [255, 0, 255];
export const WHITE: Rgb = [255, 255, 255];

/** `size`×`size` 的图：背景色上按顺序叠画各层（后画的盖住先画的；返回 null 的像素不画）。 */
export function paint(size: number, background: Rgb, layers: readonly Painter[]): Uint8Array {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let color: Rgb = background;
      for (const layer of layers) color = layer(x, y) ?? color;
      data.set([color[0], color[1], color[2], 255], (y * size + x) * 4);
    }
  return encodePng({ width: size, height: size, data });
}

/** 实心圆（圆心与半径为像素）。 */
export const disc =
  (cx: number, cy: number, r: number, color: Rgb): Painter =>
  (x, y) =>
    (x - cx) ** 2 + (y - cy) ** 2 <= r * r ? color : null;

/** 圆环：内半径以内不画（镂空交给更早的层或背景）。 */
export const ring =
  (cx: number, cy: number, inner: number, outer: number, color: Rgb): Painter =>
  (x, y) => {
    const d = (x - cx) ** 2 + (y - cy) ** 2;
    return d <= outer * outer && d > inner * inner ? color : null;
  };

/** 矩形 `[x0, x1) × [y0, y1)`。 */
export const rect =
  (x0: number, y0: number, x1: number, y1: number, color: Rgb): Painter =>
  (x, y) =>
    x >= x0 && x < x1 && y >= y0 && y < y1 ? color : null;

/** 夹具 ①：品红底上的白色雪人（黑帽、橙鼻、红围巾）。白色主体不能被当成背景删掉。 */
export function snowman(): Uint8Array {
  const white: Rgb = [250, 250, 248];
  return paint(512, MAGENTA, [
    disc(256, 330, 110, white),
    disc(256, 190, 75, white),
    rect(176, 236, 336, 282, [222, 50, 45]),
    rect(196, 50, 316, 130, [28, 28, 34]),
    rect(166, 116, 346, 140, [28, 28, 34]),
    rect(246, 170, 326, 220, [245, 138, 31]),
  ]);
}

/** 夹具 ②：带镂空的甜甜圈（棕色面团、粉色糖霜、黄色糖粒）。中间的洞不与边缘连通，也必须判为背景。 */
export function donut(): Uint8Array {
  return paint(512, MAGENTA, [
    ring(256, 256, 70, 190, [138, 85, 48]),
    ring(256, 256, 85, 160, [242, 123, 166]),
    rect(226, 96, 286, 146, [249, 210, 43]),
    rect(366, 226, 416, 286, [249, 210, 43]),
    rect(226, 366, 286, 416, [249, 210, 43]),
    rect(96, 226, 146, 286, [249, 210, 43]),
  ]);
}

/** 主体里的「粉紫」：离品红背景色差 > 12（不是背景），最近的调色板色是紫（与背景 ΔE < 20，不参与映射）。 */
export const PINK_PURPLE: Rgb = [176, 70, 200];

/** 夹具 ③：含近背景色的主体——粉紫的方块配深绿边框与黄心。 */
export function nearBackground(): Uint8Array {
  return paint(512, MAGENTA, [
    rect(136, 136, 376, 376, [31, 107, 58]),
    rect(166, 166, 346, 346, PINK_PURPLE),
    rect(226, 226, 286, 286, [249, 210, 43]),
  ]);
}

/**
 * 与 `fake-multi` 同构：白底居中的圆，从正上方顺时针等分成 `colors.length` 个扇形，一扇一色；`coverage` 是圆占画面的
 * 面积比例。
 */
export function sectors(colors: readonly Rgb[], coverage = 0.45, size = 512): Uint8Array {
  const r = Math.sqrt((coverage * size * size) / Math.PI);
  const c = size / 2;
  return paint(size, WHITE, [
    (x, y) => {
      const [dx, dy] = [x + 0.5 - c, y + 0.5 - c];
      if (dx * dx + dy * dy > r * r) return null;
      const turn = (Math.atan2(dx, -dy) / (2 * Math.PI) + 1) % 1;
      return colors[Math.min(colors.length - 1, Math.floor(turn * colors.length))] as Rgb;
    },
  ]);
}

/** 渐变背景（不是纯色）：边缘纯色比例过低。 */
export function gradient(): Uint8Array {
  return paint(256, WHITE, [(x, y) => [x, y, 128] as const, disc(128, 128, 60, [224, 51, 46])]);
}

/** 主体太小：占画面不到 4%。 */
export function tiny(): Uint8Array {
  return paint(256, MAGENTA, [disc(128, 128, 20, [224, 51, 46])]);
}
