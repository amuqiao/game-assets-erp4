// 帧素材的工序（ADR-0042 §6，M11 阶段 2a）：普通函数，不登记成工艺，每处只有一种做法；带身份常量 `{ id, version }`，
// 由游戏写进报告。全部是纯 TS、确定性（同输入同输出，只用固定的遍历顺序）。
// - 缩放 `resizeRgba`：面积平均（盒式滤波按覆盖比例加权），在预乘 alpha 下做，透明边不发黑；
// - 网格转横条 `gridToStrip`：一张按网格画了 N 帧的图 → 按格切开 → 各帧取内容框 → 共同比例缩放、按锚点（`FitAnchor`，默认底边居中，图标用水平垂直居中）放置、留白
//   （不透明时按帧宽高比铺满裁切）→ 横向拼接；读出每格是否为空、是否触边、多画了哪几格；
// - 九宫格规整 `nineSliceFit`：按交付尺寸与边距把四角等比搬运、边带单向拉伸、中心双向拉伸，再把边带沿拉伸方向取
//   平均，游戏里拉伸时边带不变形；读出规整前的边带残差。

/** Pixels as RGBA8, row-major, `data.length === width * height * 4`. */
export interface RgbaImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

/** 工序身份：改了做法就 version + 1，报告据此知道件是哪一版工序做的。 */
export interface ProcessIdentity {
  readonly id: string;
  readonly version: number;
}

export const RESIZE_PROCESS: ProcessIdentity = Object.freeze({ id: "resize_area", version: 1 });
export const GRID_STRIP_PROCESS: ProcessIdentity = Object.freeze({ id: "grid_strip", version: 1 });
export const NINE_SLICE_PROCESS: ProcessIdentity = Object.freeze({ id: "nine_slice", version: 2 });

/**
 * 内容放进帧时的锚点：`bottom` 水平居中、底边贴留白线（脚底基线对齐，游戏对象的皮肤图）；`center` 水平垂直都居中
 * （图标、按钮）。
 */
export type FitAnchor = "bottom" | "center";

/** alpha 不低于它的像素算内容（低于它的是抗锯齿的淡边或杂点，不撑大内容框）。 */
export const CONTENT_ALPHA_MIN = 32;
/** 网格的行数、列数上限（一张图最多 4 × 4 = 16 帧）。 */
export const GRID_MAX = 4;
/** 挑网格时每个空格的代价（与格的宽高比偏差的对数同量纲）：宁可宽高比差一点，也少空几格。 */
const EMPTY_CELL_COST = 0.1;

/** 整数像素矩形。 */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** 生图的画布尺寸（由游戏给出，如 `images.generate` 的几档）。 */
export interface Canvas {
  readonly width: number;
  readonly height: number;
}

/** 网格布局：画布、列数、行数与每格的像素尺寸（画布除不尽的余数留在右边与下边，不用）。 */
export interface GridLayout {
  readonly canvas: Canvas;
  readonly columns: number;
  readonly rows: number;
  readonly cell: { readonly width: number; readonly height: number };
}

export function blankImage(width: number, height: number): RgbaImage {
  return { width, height, data: new Uint8Array(width * height * 4) };
}

/** 截取一块（框必须在图内）。 */
export function cropImage(image: RgbaImage, box: Box): RgbaImage {
  if (box.x < 0 || box.y < 0 || box.width < 1 || box.height < 1)
    throw new RangeError(`crop box ${JSON.stringify(box)} is empty or negative`);
  if (box.x + box.width > image.width || box.y + box.height > image.height)
    throw new RangeError(`crop box ${JSON.stringify(box)} leaves the ${image.width}×${image.height} image`);
  const out = blankImage(box.width, box.height);
  for (let y = 0; y < box.height; y++) {
    const from = ((box.y + y) * image.width + box.x) * 4;
    out.data.set(image.data.subarray(from, from + box.width * 4), y * box.width * 4);
  }
  return out;
}

/** 把 `source` 原样盖到 `target` 的 (x, y)（不混合；超出的部分报错）。 */
function paste(target: RgbaImage, source: RgbaImage, x: number, y: number): void {
  if (x < 0 || y < 0 || x + source.width > target.width || y + source.height > target.height)
    throw new RangeError(
      `paste at ${x},${y} of ${source.width}×${source.height} leaves ${target.width}×${target.height}`,
    );
  for (let row = 0; row < source.height; row++)
    target.data.set(
      source.data.subarray(row * source.width * 4, (row + 1) * source.width * 4),
      ((y + row) * target.width + x) * 4,
    );
}

/** 一维面积平均的权重：目标第 d 个像素覆盖源 [d·s, (d+1)·s)，按每个源像素被覆盖的长度加权。 */
function areaWeights(from: number, to: number): { start: number; weights: number[] }[] {
  const scale = from / to;
  return Array.from({ length: to }, (_, d) => {
    const [a, b] = [d * scale, (d + 1) * scale];
    const start = Math.floor(a);
    const end = Math.min(from, Math.ceil(b));
    const weights: number[] = [];
    for (let i = start; i < end; i++) weights.push((Math.min(b, i + 1) - Math.max(a, i)) / (b - a));
    return { start, weights };
  });
}

/** 面积平均缩放到 `width` × `height`（先横后纵，预乘 alpha）。放大时等于最近邻。 */
export function resizeRgba(image: RgbaImage, width: number, height: number): RgbaImage {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1)
    throw new RangeError(`resize to ${width}×${height}`);
  if (width === image.width && height === image.height) return { ...image, data: image.data.slice() };
  const { width: sw, height: sh, data } = image;
  const premultiplied = new Float64Array(sw * sh * 4);
  for (let p = 0; p < sw * sh; p++) {
    const alpha = (data[p * 4 + 3] as number) / 255;
    for (let c = 0; c < 3; c++) premultiplied[p * 4 + c] = (data[p * 4 + c] as number) * alpha;
    premultiplied[p * 4 + 3] = data[p * 4 + 3] as number;
  }
  const columns = areaWeights(sw, width);
  const across = new Float64Array(sh * width * 4);
  for (let y = 0; y < sh; y++)
    for (let x = 0; x < width; x++) {
      const { start, weights } = columns[x] as { start: number; weights: number[] };
      for (let c = 0; c < 4; c++) {
        let sum = 0;
        for (let i = 0; i < weights.length; i++)
          sum += (premultiplied[(y * sw + start + i) * 4 + c] as number) * (weights[i] as number);
        across[(y * width + x) * 4 + c] = sum;
      }
    }
  const rows = areaWeights(sh, height);
  const out = blankImage(width, height);
  for (let y = 0; y < height; y++) {
    const { start, weights } = rows[y] as { start: number; weights: number[] };
    for (let x = 0; x < width; x++) {
      const sum = [0, 0, 0, 0];
      for (let i = 0; i < weights.length; i++)
        for (let c = 0; c < 4; c++)
          sum[c] = (sum[c] as number) + (across[((start + i) * width + x) * 4 + c] as number) * (weights[i] as number);
      const alpha = sum[3] as number;
      const o = (y * width + x) * 4;
      for (let c = 0; c < 3; c++)
        out.data[o + c] = alpha <= 0 ? 0 : Math.min(255, Math.round(((sum[c] as number) * 255) / alpha));
      out.data[o + 3] = Math.min(255, Math.round(alpha));
    }
  }
  return out;
}

/** 内容框：alpha ≥ `CONTENT_ALPHA_MIN` 的像素的包围盒（在 `within` 内找，坐标相对整图）；没有内容为 null。 */
export function contentBox(image: RgbaImage, within: Box = { x: 0, y: 0, width: image.width, height: image.height }) {
  let [x0, y0, x1, y1] = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, -1, -1];
  for (let y = within.y; y < within.y + within.height; y++)
    for (let x = within.x; x < within.x + within.width; x++) {
      if ((image.data[(y * image.width + x) * 4 + 3] as number) < CONTENT_ALPHA_MIN) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  return x1 < 0 ? null : ({ x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 } satisfies Box);
}

/** 指定列数与行数的布局（列、行各 1–`GRID_MAX`；格不能小于 1 像素）。 */
export function gridLayout(columns: number, rows: number, canvas: Canvas): GridLayout {
  for (const n of [columns, rows])
    if (!Number.isInteger(n) || n < 1 || n > GRID_MAX)
      throw new RangeError(`grid ${columns}×${rows} is not 1–${GRID_MAX}`);
  const cell = { width: Math.floor(canvas.width / columns), height: Math.floor(canvas.height / rows) };
  if (cell.width < 1 || cell.height < 1)
    throw new RangeError(`grid ${columns}×${rows} does not fit ${canvas.width}×${canvas.height}`);
  return { canvas, columns, rows, cell };
}

/**
 * 在画布档位里挑网格（ADR-0042 §4：选与出图档位最贴近的网格）：放得下 `frames` 帧、行列都不超过 `GRID_MAX`，格的
 * 宽高比与帧（`aspect` = 帧宽 / 帧高）的对数偏差加上空格代价最小；同分取先出现的（画布按给的顺序、列数从少到多）。
 */
export function pickGrid(frames: number, aspect: number, canvases: readonly Canvas[]): GridLayout {
  if (!Number.isInteger(frames) || frames < 1 || frames > GRID_MAX * GRID_MAX)
    throw new RangeError(`${frames} frames do not fit a ${GRID_MAX}×${GRID_MAX} grid`);
  if (!(aspect > 0)) throw new RangeError(`frame aspect ${aspect}`);
  let best: { layout: GridLayout; score: number } | null = null;
  for (const canvas of canvases)
    for (let columns = 1; columns <= Math.min(frames, GRID_MAX); columns++) {
      const rows = Math.ceil(frames / columns);
      if (rows > GRID_MAX) continue;
      const layout = gridLayout(columns, rows, canvas);
      const score =
        Math.abs(Math.log(layout.cell.width / layout.cell.height / aspect)) +
        EMPTY_CELL_COST * (columns * rows - frames);
      if (best === null || score < best.score - 1e-12) best = { layout, score };
    }
  if (best === null) throw new RangeError("no canvas to pick a grid from");
  return best.layout;
}

/** 第 i 格在画布上的框（按阅读顺序：先行内从左到右，再从上到下）。 */
export function cellBox(layout: GridLayout, index: number): Box {
  const { columns, cell } = layout;
  return { x: (index % columns) * cell.width, y: Math.floor(index / columns) * cell.height, ...cell };
}

/** 一格的读数：内容框（相对格）、是否触到格边（可能跨格或被格切掉）。 */
export interface CellReading {
  readonly index: number;
  readonly content: Box | null;
  readonly touches_edge: boolean;
}

/** 切开网格，读出每格（全部格，含第 `frames` 格以后的）。图必须是布局的画布尺寸。 */
export function readGrid(image: RgbaImage, layout: GridLayout): CellReading[] {
  if (image.width !== layout.canvas.width || image.height !== layout.canvas.height)
    throw new RangeError(
      `image ${image.width}×${image.height} is not the layout's canvas ${layout.canvas.width}×${layout.canvas.height}`,
    );
  return Array.from({ length: layout.columns * layout.rows }, (_, index) => {
    const box = cellBox(layout, index);
    const found = contentBox(image, box);
    const content = found === null ? null : { ...found, x: found.x - box.x, y: found.y - box.y };
    const touches_edge =
      content !== null &&
      (content.x === 0 ||
        content.y === 0 ||
        content.x + content.width === box.width ||
        content.y + content.height === box.height);
    return { index, content, touches_edge };
  });
}

/** 等尺寸的帧横向拼成横条。 */
export function joinStrip(frames: readonly RgbaImage[]): RgbaImage {
  const [first] = frames;
  if (first === undefined) throw new RangeError("a strip needs at least one frame");
  if (frames.some((f) => f.width !== first.width || f.height !== first.height))
    throw new RangeError("every frame of a strip has the same size");
  const strip = blankImage(first.width * frames.length, first.height);
  for (const [i, frame] of frames.entries()) paste(strip, frame, i * first.width, 0);
  return strip;
}

export interface GridStripOptions {
  readonly frames: number;
  readonly frame_width: number;
  readonly frame_height: number;
  /** 透明底：各帧取内容框、共同比例缩放、底边居中留白；否则每格按帧宽高比居中裁切后铺满。 */
  readonly alpha: boolean;
  /** 留白占帧宽、帧高的比例（每边，0–0.4），只在透明底时用。 */
  readonly padding: number;
  /** 透明底时内容在帧里的锚点；默认 `bottom`。 */
  readonly anchor?: FitAnchor;
  /** 不透明时每格裁切框缩到帧尺寸用的重采样；默认面积平均 `resizeRgba`（放大等于最近邻），放大背景传 `resizeLanczos`。 */
  readonly resample?: (image: RgbaImage, width: number, height: number) => RgbaImage;
}

export interface GridStripResult {
  readonly strip: RgbaImage;
  /** 全部格的读数。 */
  readonly cells: readonly CellReading[];
  /** 该有内容却是空的格（序号从 0 起）：调用方据此判失败。 */
  readonly empty: readonly number[];
  /** 第 `frames` 格以后却有内容的格（多画了）。 */
  readonly extra: readonly number[];
  /** 源像素到帧像素的比例（透明底时各帧共用；铺满时是裁切框到帧的比例）。 */
  readonly scale: number;
  /** 不透明（铺满）时每格的裁切框尺寸（源像素）；透明底时没有。 */
  readonly crop?: { readonly width: number; readonly height: number };
}

/**
 * 网格转横条（`GRID_STRIP_PROCESS`）。透明底：各帧按自己的内容框切出，取最大内容框定共同比例，缩放后在帧里水平居中、
 * 底边贴着留白线（脚底基线对齐）；空格留成透明帧（由 `empty` 报出）。不透明：每格取与帧同宽高比的居中最大框，缩放铺满。
 */
export function gridToStrip(image: RgbaImage, layout: GridLayout, options: GridStripOptions): GridStripResult {
  const { frames, frame_width: fw, frame_height: fh, alpha, padding } = options;
  if (frames < 1 || frames > layout.columns * layout.rows)
    throw new RangeError(`${frames} frames do not fit the ${layout.columns}×${layout.rows} grid`);
  if (!(padding >= 0 && padding <= 0.4)) throw new RangeError(`padding ${padding} is not 0–0.4`);
  const cells = readGrid(image, layout);
  const used = cells.slice(0, frames);
  const empty = used.filter((c) => c.content === null).map((c) => c.index);
  const extra = cells
    .slice(frames)
    .filter((c) => c.content !== null)
    .map((c) => c.index);
  if (!alpha) {
    const { cell } = layout;
    const cropWidth = Math.min(cell.width, Math.round((cell.height * fw) / fh));
    const cropHeight = Math.min(cell.height, Math.round((cell.width * fh) / fw));
    const strip = joinStrip(
      used.map((c) => {
        const box = cellBox(layout, c.index);
        const crop = {
          x: box.x + Math.floor((cell.width - cropWidth) / 2),
          y: box.y + Math.floor((cell.height - cropHeight) / 2),
          width: cropWidth,
          height: cropHeight,
        };
        return (options.resample ?? resizeRgba)(cropImage(image, crop), fw, fh);
      }),
    );
    return { strip, cells, empty, extra, scale: fw / cropWidth, crop: { width: cropWidth, height: cropHeight } };
  }
  const boxes = used.flatMap((c) => (c.content === null ? [] : [c.content]));
  const [availWidth, availHeight] = [fw * (1 - 2 * padding), fh * (1 - 2 * padding)];
  const scale =
    boxes.length === 0
      ? 1
      : Math.min(
          availWidth / Math.max(...boxes.map((b) => b.width)),
          availHeight / Math.max(...boxes.map((b) => b.height)),
        );
  const baseline = fh - Math.round(fh * padding);
  const strip = joinStrip(
    used.map((c) => {
      const frame = blankImage(fw, fh);
      if (c.content === null) return frame;
      const box = cellBox(layout, c.index);
      const source = cropImage(image, { ...c.content, x: box.x + c.content.x, y: box.y + c.content.y });
      const [w, h] = [
        Math.max(1, Math.min(fw, Math.round(c.content.width * scale))),
        Math.max(1, Math.min(baseline, Math.round(c.content.height * scale))),
      ];
      const y = (options.anchor ?? "bottom") === "center" ? Math.floor((fh - h) / 2) : baseline - h;
      paste(frame, resizeRgba(source, w, h), Math.floor((fw - w) / 2), y);
      return frame;
    }),
  );
  return { strip, cells, empty, extra, scale };
}

/** 九宫格边距（交付尺寸下的像素）。 */
export interface Slice {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export interface NineSliceResult {
  readonly image: RgbaImage;
  /** 源像素到交付像素的比例（四角等比搬运用的那一个）。 */
  readonly scale: number;
  /** 规整前各边带沿拉伸方向的平均绝对偏差（0–255，RGBA 四通道平均）：越大说明边带原本越不均匀。 */
  readonly residual: Slice;
}

/** 预乘后的一个像素（浮点）。 */
const premultipliedAt = (image: RgbaImage, x: number, y: number): [number, number, number, number] => {
  const o = (y * image.width + x) * 4;
  const a = (image.data[o + 3] as number) / 255;
  return [
    (image.data[o] as number) * a,
    (image.data[o + 1] as number) * a,
    (image.data[o + 2] as number) * a,
    image.data[o + 3] as number,
  ];
};

/**
 * 把一条边带沿拉伸方向拉平：`horizontal` 为真时边带横向拉伸（上、下边带），每行一个颜色；否则每列一个。颜色取边带两端
 * （紧挨着两个角的那两个像素）的平均，所以边带和四角接得上；取整条的平均会在边微微鼓出时和角错开一个台阶（真实出图的
 * 托盘）。返回规整前的平均绝对偏差。
 */
function flattenBand(image: RgbaImage, band: Box, horizontal: boolean): number {
  if (band.width < 1 || band.height < 1) return 0;
  const [lines, span] = horizontal ? [band.height, band.width] : [band.width, band.height];
  const at = (line: number, i: number): [number, number] =>
    horizontal ? [band.x + i, band.y + line] : [band.x + line, band.y + i];
  let deviation = 0;
  for (let line = 0; line < lines; line++) {
    const mean = [0, 0, 0, 0];
    for (const i of [0, span - 1]) {
      const p = premultipliedAt(image, ...at(line, i));
      for (let c = 0; c < 4; c++) mean[c] = (mean[c] as number) + (p[c] as number) / 2;
    }
    const alpha = mean[3] as number;
    const color = [0, 1, 2].map((c) =>
      alpha <= 0 ? 0 : Math.min(255, Math.round(((mean[c] as number) * 255) / alpha)),
    );
    for (let i = 0; i < span; i++) {
      const [x, y] = at(line, i);
      const o = (y * image.width + x) * 4;
      for (let c = 0; c < 3; c++) deviation += Math.abs((image.data[o + c] as number) - (color[c] as number));
      deviation += Math.abs((image.data[o + 3] as number) - Math.round(alpha));
      image.data.set([...color, Math.min(255, Math.round(alpha))], o);
    }
  }
  return Math.round((deviation / (lines * span * 4)) * 100) / 100;
}

/**
 * 九宫格规整（`NINE_SLICE_PROCESS`）：源图按共同比例 `scale = min(源宽 / 宽, 源高 / 高)` 量出源上的边距，九块各自
 * 缩放到交付尺寸下的位置（四角等比、上下边带只横向拉伸、左右边带只纵向拉伸、中心双向），再把四条边带沿拉伸方向拉平（取
 * 两端紧挨角的像素的平均）。
 * 边距必须放得进交付尺寸（左 + 右 < 宽、上 + 下 < 高）。
 */
export function nineSliceFit(source: RgbaImage, width: number, height: number, slice: Slice): NineSliceResult {
  const { top, right, bottom, left } = slice;
  if ([top, right, bottom, left].some((m) => !Number.isInteger(m) || m < 0))
    throw new RangeError(`slice ${JSON.stringify(slice)} is not non-negative integers`);
  if (left + right >= width || top + bottom >= height)
    throw new RangeError(`slice ${JSON.stringify(slice)} does not fit ${width}×${height}`);
  const scale = Math.min(source.width / width, source.height / height);
  const sourceMargins = (a: number, b: number, length: number): [number, number] => {
    let [sa, sb] = [Math.round(a * scale), Math.round(b * scale)];
    while (sa + sb > length - 1)
      if (sb >= sa) sb -= 1;
      else sa -= 1;
    return [sa, sb];
  };
  const [sl, sr] = sourceMargins(left, right, source.width);
  const [st, sb] = sourceMargins(top, bottom, source.height);
  const spans = (s0: number, s1: number, sLength: number, d0: number, d1: number, dLength: number) => [
    { s: 0, sl: s0, d: 0, dl: d0 },
    { s: s0, sl: sLength - s0 - s1, d: d0, dl: dLength - d0 - d1 },
    { s: sLength - s1, sl: s1, d: dLength - d1, dl: d1 },
  ];
  const image = blankImage(width, height);
  for (const col of spans(sl, sr, source.width, left, right, width))
    for (const row of spans(st, sb, source.height, top, bottom, height)) {
      if (col.dl === 0 || row.dl === 0) continue;
      if (col.sl === 0 || row.sl === 0) throw new RangeError(`slice ${JSON.stringify(slice)} has an empty source part`);
      const part = cropImage(source, { x: col.s, y: row.s, width: col.sl, height: row.sl });
      paste(image, resizeRgba(part, col.dl, row.dl), col.d, row.d);
    }
  const middleWidth = width - left - right;
  const middleHeight = height - top - bottom;
  const residual = {
    top: flattenBand(image, { x: left, y: 0, width: middleWidth, height: top }, true),
    right: flattenBand(image, { x: width - right, y: top, width: right, height: middleHeight }, false),
    bottom: flattenBand(image, { x: left, y: height - bottom, width: middleWidth, height: bottom }, true),
    left: flattenBand(image, { x: 0, y: top, width: left, height: middleHeight }, false),
  };
  return { image, scale: Math.round((1 / scale) * 10000) / 10000, residual };
}
