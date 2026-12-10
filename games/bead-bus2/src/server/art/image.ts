// 图像读取（B2-0005 §4）：四边定背景主导色、全图按色差判背景、像素映射到调色板、取前景包围盒。输入是
// `@erp4/sdk/png` 解出的 RGBA8；同一张图得到同样
// 的结果（只用确定的遍历顺序与固定的平局规则）。
import type { RgbaImage } from "@erp4/sdk/png";
import { PALETTE } from "../../shared/core/palette.ts";
import { deltaE2000, hexOf, type Lab, nearestPalette, PALETTE_LAB, rgbToLab } from "./color.ts";

/** alpha 低于它的像素直接是背景。 */
export const ALPHA_THRESHOLD = 128;
/** 边缘像素与主导色色差不超过它视为同色。 */
export const EDGE_SAME_DELTA = 8;
/** 边缘与主导色同色的比例下限：低于它判「背景不是纯色」。 */
export const EDGE_PURITY_MIN = 0.7;
/** 全图像素与主导色色差不超过它判为背景（不要求与边缘连通）。 */
export const BACKGROUND_DELTA = 12;
/** 与背景主导色色差低于它的调色板色不参与映射。 */
export const EXCLUDE_DELTA = 20;
/** 主体（非背景像素）占画面的比例下限。 */
export const SUBJECT_SHARE_MIN = 0.04;
/** 边缘主导色的候选个数（出现最多的若干种精确颜色）。 */
const EDGE_CANDIDATES = 16;

/** 背景主导色：纯色（`hex`）或透明（边缘多为透明像素）。 */
export type Background =
  | { readonly kind: "COLOR"; readonly hex: string; readonly purity: number }
  | { readonly kind: "TRANSPARENT"; readonly hex: null; readonly purity: number };

const rgbKey = (data: Uint8Array, o: number): number =>
  ((data[o] as number) << 16) | ((data[o + 1] as number) << 8) | (data[o + 2] as number);
const keyRgb = (key: number): [number, number, number] => [(key >> 16) & 255, (key >> 8) & 255, key & 255];

/** 四条边上的像素偏移（每个像素只算一次）。 */
function edgeOffsets(width: number, height: number): number[] {
  const offsets: number[] = [];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (y === 0 || y === height - 1 || x === 0 || x === width - 1) offsets.push((y * width + x) * 4);
  return offsets;
}

/** 第 1 步前半：四边像素的主导色与纯色比例。 */
export function detectBackground(image: RgbaImage): Background {
  const offsets = edgeOffsets(image.width, image.height);
  let transparent = 0;
  const counts = new Map<number, number>();
  for (const o of offsets) {
    if ((image.data[o + 3] as number) < ALPHA_THRESHOLD) transparent += 1;
    else {
      const key = rgbKey(image.data, o);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  const total = offsets.length;
  const distinct = [...counts].sort(([ka, a], [kb, b]) => b - a || ka - kb);
  const labs = new Map(distinct.map(([key]) => [key, rgbToLab(...keyRgb(key))]));
  let best: { key: number; same: number } | null = null;
  for (const [candidate] of distinct.slice(0, EDGE_CANDIDATES)) {
    const lab = labs.get(candidate) as Lab;
    let same = 0;
    for (const [key, count] of distinct) if (deltaE2000(lab, labs.get(key) as Lab) <= EDGE_SAME_DELTA) same += count;
    if (best === null || same > best.same) best = { key: candidate, same };
  }
  if (best === null || transparent >= best.same) return { kind: "TRANSPARENT", hex: null, purity: transparent / total };
  return { kind: "COLOR", hex: hexOf(...keyRgb(best.key)), purity: best.same / total };
}

/** 与背景主导色色差 < 20 的调色板序号（透明背景时为空）。 */
export function excludedColors(background: Background): number[] {
  if (background.kind === "TRANSPARENT") return [];
  const lab = labOfHex(background.hex);
  return PALETTE_LAB.flatMap((p, i) => (deltaE2000(lab, p) < EXCLUDE_DELTA ? [i] : []));
}

export const labOfHex = (hex: string): Lab =>
  rgbToLab(
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  );

/** 每像素的类：-1 背景，否则调色板序号。 */
export interface Labels {
  readonly width: number;
  readonly height: number;
  readonly labels: Int8Array;
}

/**
 * 第 1 步后半与第 3 步的映射：透明或与主导色色差 ≤ 12 的像素是背景；其余像素取最近的参与映射的调色板色（`nearestPalette`，
 * 平局取序号小的）。`background` 为 null（铺满构图，不去背景）时只有透明像素是背景。按精确颜色缓存，一张图里每种颜色只算
 * 一次。
 */
export function labelImage(image: RgbaImage, background: Background | null, excluded: readonly number[]): Labels {
  const bgLab = background?.kind === "COLOR" ? labOfHex(background.hex) : null;
  const allowed = PALETTE.map((_, i) => i).filter((i) => !excluded.includes(i));
  if (allowed.length === 0) throw new Error("every palette color is excluded");
  const cache = new Map<number, number>();
  const classify = (key: number): number => {
    const lab = rgbToLab(...keyRgb(key));
    if (bgLab !== null && deltaE2000(lab, bgLab) <= BACKGROUND_DELTA) return -1;
    return nearestPalette(lab, allowed);
  };
  const { width, height, data } = image;
  const labels = new Int8Array(width * height);
  for (let p = 0; p < width * height; p++) {
    const o = p * 4;
    if ((data[o + 3] as number) < ALPHA_THRESHOLD) {
      labels[p] = -1;
      continue;
    }
    const key = rgbKey(data, o);
    let label = cache.get(key);
    if (label === undefined) {
      label = classify(key);
      cache.set(key, label);
    }
    labels[p] = label;
  }
  return { width, height, labels };
}

/** 整数像素矩形。 */
export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** 取景框：像素坐标（像素 p 占 [p, p + 1)），可以是小数，可以伸出图外（图外的像素不参与投票与一致率）。 */
export interface Frame {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** 第 2 步：非背景像素的包围盒与像素数；没有主体时为 null。 */
export function subjectBox(labels: Labels): { box: Rect; pixels: number } | null {
  const { width, height } = labels;
  let [x0, y0, x1, y1, pixels] = [width, height, -1, -1, 0];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if ((labels.labels[y * width + x] as number) < 0) continue;
      pixels += 1;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  return x1 < 0 ? null : { box: { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }, pixels };
}

/** 居中、按目标宽高比取最大的取景框（不缩放原图）。 */
export function centerFrame(imageWidth: number, imageHeight: number, width: number, height: number): Frame {
  const h = Math.min(imageHeight, (imageWidth * height) / width);
  const w = (h * width) / height;
  return { x: (imageWidth - w) / 2, y: (imageHeight - h) / 2, w, h };
}

/** 透明像素（alpha 低于阈值）的个数。 */
export function transparentPixels(image: RgbaImage): number {
  let n = 0;
  for (let p = 3; p < image.data.length; p += 4) if ((image.data[p] as number) < ALPHA_THRESHOLD) n += 1;
  return n;
}

/** 网格：行字符串，`.` 为空格，其余字符是调色板键。 */
export interface Grid {
  readonly width: number;
  readonly height: number;
  readonly rows: readonly string[];
}
