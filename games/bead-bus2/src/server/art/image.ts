// 管线第 1–3 步（B2-0005 §4）：四边定背景主导色、全图按色差判背景、像素映射到调色板、取景（前景包围盒扩到预设
// 宽高比；两种构图都是透明前景，R63）、多切法切格投票与像素一致率。输入是 `@erp4/sdk/png` 解出的 RGBA8；同一张图得到同样
// 的结果（只用确定的遍历顺序与固定的平局规则）。
import type { RgbaImage } from "@erp4/sdk/png";
import { EMPTY_CELL, PALETTE } from "../../shared/palette.ts";
import { deltaE2000, hexOf, type Lab, PALETTE_LAB, paletteDistance, rgbToLab } from "./color.ts";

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
/** 投票时每格四边各内缩的比例。 */
export const CELL_INSET = 0.2;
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
 * 第 1 步后半与第 3 步的映射：透明或与主导色色差 ≤ 12 的像素是背景；其余像素取最近的参与映射的调色板色（平局取
 * 序号小的）。`background` 为 null（铺满构图，不去背景）时只有透明像素是背景。按精确颜色缓存，一张图里每种颜色只算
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
    let best = allowed[0] as number;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const i of allowed) {
      const d = deltaE2000(lab, PALETTE_LAB[i] as Lab);
      if (d < bestDistance) {
        bestDistance = d;
        best = i;
      }
    }
    return best;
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

/** 第 2 步：前景包围盒以中心扩到 `width : height`（只扩不缩、不拉伸）。 */
export function subjectFrame(box: Rect, width: number, height: number): Frame {
  const [cx, cy] = [box.x + box.w / 2, box.y + box.h / 2];
  const [w, h] =
    box.w * height >= box.h * width ? [box.w, (box.w * height) / width] : [(box.h * width) / height, box.h];
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

/** 铺满的取景：整图居中裁成 `width : height`（只裁不拉伸、不去背景）。 */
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

/** 亚格平移（暂定 3 × 3 种，1/3 格步长），以格宽 / 格高的三分之一计；不平移的一种排第一。 */
export const CUT_SHIFTS: readonly (readonly [number, number])[] = [0, -1, 1].flatMap((dy) =>
  [0, -1, 1].map((dx) => [dx, dy] as const),
);

/** 平移后的取景框（`shift` 以 1/3 格计）。 */
export function shiftFrame(frame: Frame, width: number, height: number, [dx, dy]: readonly [number, number]): Frame {
  return { ...frame, x: frame.x + (dx * frame.w) / width / 3, y: frame.y + (dy * frame.h) / height / 3 };
}

/** 中心落在 `[a, b)` 里、且在 `[0, limit)` 内的像素下标范围 `[p0, p1)`。 */
function pixelSpan(a: number, b: number, limit: number): [number, number] {
  return [Math.max(0, Math.ceil(a - 0.5)), Math.min(limit, Math.ceil(b - 0.5))];
}

/** 一格（第 `index` 格，共 `cells` 格）在取景框一条边上的像素范围；`inset` 为真时四边各内缩 20%（内缩后没有像素用整格）。 */
function cellPixels(origin: number, length: number, index: number, cells: number, limit: number, inset: boolean) {
  const size = length / cells;
  const [a, b] = [origin + index * size, origin + (index + 1) * size];
  if (inset) {
    const m = size * CELL_INSET;
    const [p0, p1] = pixelSpan(a + m, b - m, limit);
    if (p1 > p0) return [p0, p1] as const;
  }
  return pixelSpan(a, b, limit);
}

/**
 * 第 3 步的投票：每格内缩 20% 后（只数图内像素），背景过半为空格，否则取各像素调色板色的众数（平局取序号小的）；一格
 * 里没有图内像素时为空格。
 */
export function voteGrid(labels: Labels, frame: Frame, width: number, height: number): Grid {
  const rows: string[] = [];
  const counts = new Array<number>(PALETTE.length).fill(0);
  for (let cy = 0; cy < height; cy++) {
    const [ya, yb] = cellPixels(frame.y, frame.h, cy, height, labels.height, true);
    let row = "";
    for (let cx = 0; cx < width; cx++) {
      const [xa, xb] = cellPixels(frame.x, frame.w, cx, width, labels.width, true);
      counts.fill(0);
      let [empty, total] = [0, 0];
      for (let y = ya; y < yb; y++)
        for (let x = xa; x < xb; x++) {
          const label = labels.labels[y * labels.width + x] as number;
          total += 1;
          if (label < 0) empty += 1;
          else counts[label] = (counts[label] as number) + 1;
        }
      if (total === 0 || empty * 2 > total) {
        row += EMPTY_CELL;
        continue;
      }
      let best = 0;
      for (let i = 1; i < counts.length; i++) if ((counts[i] as number) > (counts[best] as number)) best = i;
      row += (PALETTE[best] as (typeof PALETTE)[number]).key;
    }
    rows.push(row);
  }
  return { width, height, rows };
}

/**
 * 像素一致率（保真分，B2-0005 §4，R63 改为只量前景）：取景框内「前景像素或落在珠格里的像素」中，类（经 `recolor` 换成
 * 合并后的颜色）与其所在格一致的比例。背景像素落在空格不计（留空的空格不是画面，背景多少不应抬高分数）；前景像素落在
 * 空格、背景像素落在珠格都算不一致。`recolor` 是调色板序号映射（不合并时为恒等）。`tolerance` > 0 时是容差一致率
 * （R64，给加工后的网格用）：像素的颜色与所在格的颜色色差不超过它也算一致。
 */
export function agreement(labels: Labels, frame: Frame, grid: Grid, recolor: readonly number[], tolerance = 0): number {
  return tableAgreement(agreementTable(labels, frame, grid.width, grid.height, recolor), grid, tolerance);
}

/**
 * 一致率的预计算（R65）：每格取景像素按「重映射后的调色板序号」计数（最后一格计前景外的像素）。加工回环每一步都要算
 * 保真分，先把整张原图压成每格的直方图，之后每张网格只按格数算，结果与逐像素算完全相同。
 */
export interface AgreementTable {
  readonly width: number;
  readonly height: number;
  /** `counts[cell × (调色板色数 + 1) + 序号]`；序号 = 调色板色数 表示背景像素。 */
  readonly counts: Int32Array;
}

export function agreementTable(
  labels: Labels,
  frame: Frame,
  width: number,
  height: number,
  recolor: readonly number[],
): AgreementTable {
  const slots = PALETTE.length + 1;
  const counts = new Int32Array(width * height * slots);
  for (let cy = 0; cy < height; cy++) {
    const [ya, yb] = cellPixels(frame.y, frame.h, cy, height, labels.height, false);
    for (let cx = 0; cx < width; cx++) {
      const [xa, xb] = cellPixels(frame.x, frame.w, cx, width, labels.width, false);
      const base = (cy * width + cx) * slots;
      for (let y = ya; y < yb; y++)
        for (let x = xa; x < xb; x++) {
          const label = labels.labels[y * labels.width + x] as number;
          const got = label < 0 ? PALETTE.length : (recolor[label] as number);
          counts[base + got] = (counts[base + got] as number) + 1;
        }
    }
  }
  return { width, height, counts };
}

const CLOSE = new Map<number, readonly (readonly boolean[])[]>();
/** 色差在容差内的调色板色对（按容差缓存）。 */
function closePairs(tolerance: number): readonly (readonly boolean[])[] {
  let close = CLOSE.get(tolerance);
  if (close === undefined) {
    close = PALETTE.map((_, i) => PALETTE.map((_, j) => paletteDistance(i, j) <= tolerance));
    CLOSE.set(tolerance, close);
  }
  return close;
}

/** 由预计算算一张网格的一致率（口径同 `agreement`）。 */
export function tableAgreement(table: AgreementTable, grid: Grid, tolerance = 0): number {
  if (grid.width !== table.width || grid.height !== table.height)
    throw new RangeError(`grid ${grid.width}x${grid.height} does not match the table ${table.width}x${table.height}`);
  const slots = PALETTE.length + 1;
  const close = tolerance > 0 ? closePairs(tolerance) : null;
  let [same, total] = [0, 0];
  for (let cy = 0; cy < grid.height; cy++) {
    const row = grid.rows[cy] as string;
    for (let cx = 0; cx < grid.width; cx++) {
      const cell = row[cx] as string;
      const want = cell === EMPTY_CELL ? -1 : (KEY_INDEX.get(cell) as number);
      const base = (cy * grid.width + cx) * slots;
      for (let got = 0; got < slots; got++) {
        const n = table.counts[base + got] as number;
        if (n === 0) continue;
        const background = got === PALETTE.length;
        if (background && want < 0) continue;
        total += n;
        if (background || want < 0) continue;
        if (got === want || (close !== null && close[got]?.[want] === true)) same += n;
      }
    }
  }
  if (total === 0) throw new Error("agreement: the frame covers no foreground pixel and no bead");
  return same / total;
}

const KEY_INDEX = new Map(PALETTE.map((c, i) => [c.key, i]));
