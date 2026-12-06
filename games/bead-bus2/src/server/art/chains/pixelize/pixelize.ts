// 保轮廓的像素化（B2-0016 §7「像素化重绘」）：把一张高清插画缩成豆子网格而不丢细线条。两种做法，纯函数、确定：
// - `expand`（PixelOE，Kohaku 2024 的做法）：先在工作图（每格 p×p 像素）上按局部明暗算扩张权重——亮底上的暗细线用
//   腐蚀加粗、暗底上的亮细节用膨胀加粗，再开闭运算平滑；然后对比度感知降采样（每格 L 取中心 / 最暗 / 最亮之一，
//   a、b 取中位数），映射到调色板并按「色差 × 边界惩罚」合并到 `colors` 色。
// - `lines`（描边层 + 颜色层）：先抠出暗细线条（绝对暗且比局部中位明度暗得多），按每格线条占比得描边格，Zhang–Suen
//   细化成 1 珠宽；颜色层只用非线条像素降采样（缺色的格向邻格借色），合并到 `colors - 1` 色后叠回描边。
// 形态学运算按明度挑整像素（向量形态学的「按亮度排序」取法），不按通道各取极值，免得造出原图没有的颜色。
import type { RgbaImage } from "@erp4/sdk/png";
import { PALETTE } from "../../../../shared/palette.ts";
import { deltaE2000, type Lab, PALETTE_LAB, rgbToLab } from "../../color.ts";
import type { Frame, Grid } from "../../image.ts";
import { mergeToN } from "../../merge.ts";

/** Lab 工作图（L 0–100）。 */
export interface LabImage {
  readonly width: number;
  readonly height: number;
  readonly L: Float32Array;
  readonly A: Float32Array;
  readonly B: Float32Array;
}

export type PixelizeMethod = "expand" | "lines" | "hybrid";

export interface PixelizeOptions {
  readonly method: PixelizeMethod;
  /** 每格的工作像素边长 p（≥ 4）。 */
  readonly patch: number;
  /** 合并后的颜色上限。 */
  readonly colors: number;
  /** `expand`：腐蚀 / 膨胀的迭代次数（线条加粗的像素数）。 */
  readonly thickness: number;
  /** `lines`：线条像素的绝对明度上限（L*）。 */
  readonly line_lightness: number;
  /** `lines`：一格的线条像素占比达到它即为描边格。 */
  readonly line_share: number;
}

export interface Pixelized {
  readonly grid: Grid;
  /** 与原图逐格的一致率：珠色与该格原图平均色的 CIEDE2000 ≤ 25 的格占比。 */
  readonly fidelity: number;
  /** 描边格数（`lines`；`expand` 为 0）。 */
  readonly outline_cells: number;
}

/** 保真分的色差容差（与插画链路的容差一致率同值）。 */
const FIDELITY_TOLERANCE = 25;

const newLab = (width: number, height: number): LabImage => ({
  width,
  height,
  L: new Float32Array(width * height),
  A: new Float32Array(width * height),
  B: new Float32Array(width * height),
});

/** 中心落在 `[a, b)` 里、且在 `[0, limit)` 内的像素下标范围。 */
const span = (a: number, b: number, limit: number): [number, number] => [
  Math.max(0, Math.ceil(a - 0.5)),
  Math.min(limit, Math.ceil(b - 0.5)),
];

/**
 * 取景框按面积平均缩到 `width × height` 的 Lab 工作图（积分图求和；像素中心落在输出像素范围内的参与平均，没有像素时
 * 取最近的一个）。取景框内有透明像素是调用方的错误：铺满的插画应不透明。
 */
export function resampleLab(image: RgbaImage, frame: Frame, width: number, height: number): LabImage {
  const W = image.width;
  const H = image.height;
  const stride = W + 1;
  const sums = [
    new Float64Array(stride * (H + 1)),
    new Float64Array(stride * (H + 1)),
    new Float64Array(stride * (H + 1)),
  ];
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4;
      const at = (y + 1) * stride + x + 1;
      for (let c = 0; c < 3; c++) {
        const s = sums[c] as Float64Array;
        s[at] =
          (image.data[o + c] as number) +
          (s[at - 1] as number) +
          (s[at - stride] as number) -
          (s[at - stride - 1] as number);
      }
    }
  const out = newLab(width, height);
  const cache = new Map<number, Lab>();
  const sx = frame.w / width;
  const sy = frame.h / height;
  for (let oy = 0; oy < height; oy++) {
    let [y0, y1] = span(frame.y + oy * sy, frame.y + (oy + 1) * sy, H);
    if (y1 <= y0) [y0, y1] = clampOne(frame.y + (oy + 0.5) * sy, H);
    for (let ox = 0; ox < width; ox++) {
      let [x0, x1] = span(frame.x + ox * sx, frame.x + (ox + 1) * sx, W);
      if (x1 <= x0) [x0, x1] = clampOne(frame.x + (ox + 0.5) * sx, W);
      const n = (x1 - x0) * (y1 - y0);
      const rgb = sums.map(
        (s) =>
          Math.round(
            ((s[y1 * stride + x1] as number) -
              (s[y0 * stride + x1] as number) -
              (s[y1 * stride + x0] as number) +
              (s[y0 * stride + x0] as number)) /
              n,
          ) as number,
      ) as [number, number, number];
      const key = (rgb[0] << 16) | (rgb[1] << 8) | rgb[2];
      let lab = cache.get(key);
      if (lab === undefined) {
        lab = rgbToLab(...rgb);
        cache.set(key, lab);
      }
      const p = oy * width + ox;
      out.L[p] = lab[0];
      out.A[p] = lab[1];
      out.B[p] = lab[2];
    }
  }
  return out;
}

const clampOne = (center: number, limit: number): [number, number] => {
  const p = Math.min(limit - 1, Math.max(0, Math.floor(center)));
  return [p, p + 1];
};

const median = (values: Float32Array, n: number): number => {
  const sorted = values.subarray(0, n).sort();
  return sorted[n >> 1] as number;
};

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

/**
 * 扩张权重（PixelOE `expansion_weight`）：在步长 `stride` 的块上取明度（0–1）的局部中位数（窗口 2k）与最小、最大
 * 值（窗口 k），权重 = sigmoid((中位 − 0.5) × 9 − (亮距 − 暗距) × 4)，双线性放回每个像素并按全图极差归一。
 * 权重高（亮底、暗细节）→ 腐蚀加粗暗线；权重低 → 膨胀加粗亮细节。同时返回每像素的局部中位明度（L*）。
 */
export function expansionWeight(
  img: LabImage,
  k: number,
  stride: number,
): { weight: Float32Array; localMedian: Float32Array } {
  const { width, height, L } = img;
  const bw = Math.ceil(width / stride);
  const bh = Math.ceil(height / stride);
  const blockWeight = new Float32Array(bw * bh);
  const blockMedian = new Float32Array(bw * bh);
  const buffer = new Float32Array(4 * k * k + 4);
  for (let by = 0; by < bh; by++)
    for (let bx = 0; bx < bw; bx++) {
      const cx = bx * stride + stride / 2;
      const cy = by * stride + stride / 2;
      let n = 0;
      for (let y = Math.max(0, Math.floor(cy - k)); y < Math.min(height, Math.floor(cy + k)); y++)
        for (let x = Math.max(0, Math.floor(cx - k)); x < Math.min(width, Math.floor(cx + k)); x++)
          buffer[n++] = (L[y * width + x] as number) / 100;
      const med = median(buffer, n);
      let [lo, hi] = [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
      const half = k / 2;
      for (let y = Math.max(0, Math.floor(cy - half)); y < Math.min(height, Math.floor(cy + half)); y++)
        for (let x = Math.max(0, Math.floor(cx - half)); x < Math.min(width, Math.floor(cx + half)); x++) {
          const v = (L[y * width + x] as number) / 100;
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
      blockWeight[by * bw + bx] = sigmoid((med - 0.5) * 9 - (hi - med - (med - lo)) * 4);
      blockMedian[by * bw + bx] = med * 100;
    }
  const weight = bilinear(blockWeight, bw, bh, stride, width, height);
  let [lo, hi] = [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
  for (const v of weight) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const range = hi - lo;
  for (let i = 0; i < weight.length; i++) weight[i] = range > 0 ? ((weight[i] as number) - lo) / range : 0.5;
  return { weight, localMedian: bilinear(blockMedian, bw, bh, stride, width, height) };
}

/** 块值（块中心在 `(b + 0.5) × stride`）双线性插值到每个像素，边缘取最近块。 */
function bilinear(block: Float32Array, bw: number, bh: number, stride: number, width: number, height: number) {
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const fy = Math.min(bh - 1, Math.max(0, (y + 0.5) / stride - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(bh - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < width; x++) {
      const fx = Math.min(bw - 1, Math.max(0, (x + 0.5) / stride - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(bw - 1, x0 + 1);
      const tx = fx - x0;
      const at = (i: number, j: number) => block[j * bw + i] as number;
      out[y * width + x] =
        (at(x0, y0) * (1 - tx) + at(x1, y0) * tx) * (1 - ty) + (at(x0, y1) * (1 - tx) + at(x1, y1) * tx) * ty;
    }
  }
  return out;
}

const SQUARE: readonly (readonly [number, number])[] = [
  [0, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
  [-1, 0],
  [1, 0],
  [-1, 1],
  [0, 1],
  [1, 1],
];
const CROSS: readonly (readonly [number, number])[] = [
  [0, 0],
  [0, -1],
  [-1, 0],
  [1, 0],
  [0, 1],
];

/** 按明度挑整像素的腐蚀（取最暗）/ 膨胀（取最亮）；同明度取邻域表里靠前的（中心排第一）。 */
export function morph(img: LabImage, op: "erode" | "dilate", kernel: "square" | "cross", iterations: number): LabImage {
  const offsets = kernel === "square" ? SQUARE : CROSS;
  const { width, height } = img;
  let src = img;
  for (let it = 0; it < iterations; it++) {
    const dst = newLab(width, height);
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        let best = y * width + x;
        for (const [dx, dy] of offsets) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const q = ny * width + nx;
          const better =
            op === "erode"
              ? (src.L[q] as number) < (src.L[best] as number)
              : (src.L[q] as number) > (src.L[best] as number);
          if (better) best = q;
        }
        const p = y * width + x;
        dst.L[p] = src.L[best] as number;
        dst.A[p] = src.A[best] as number;
        dst.B[p] = src.B[best] as number;
      }
    src = dst;
  }
  return src;
}

/** 轮廓扩张（PixelOE `outline_expansion`）：按权重混合腐蚀与膨胀的结果，掺回少量原图，再闭开平滑。 */
export function outlineExpansion(img: LabImage, weight: Float32Array, thickness: number): LabImage {
  const eroded = morph(img, "erode", "square", thickness);
  const dilated = morph(img, "dilate", "square", thickness);
  const out = newLab(img.width, img.height);
  for (let p = 0; p < weight.length; p++) {
    const w = weight[p] as number;
    const keep = sigmoid((w - 0.5) * 5) * 0.25;
    for (const ch of ["L", "A", "B"] as const) {
      const mixed = (eroded[ch][p] as number) * w + (dilated[ch][p] as number) * (1 - w);
      out[ch][p] = mixed * (1 - keep) + (img[ch][p] as number) * keep;
    }
  }
  const opened = morph(out, "erode", "cross", thickness);
  return morph(morph(opened, "dilate", "cross", thickness * 2), "erode", "cross", thickness);
}

/**
 * 对比度感知降采样（PixelOE `contrast_based_downscale` 的 `find_pixel`）：每格 p×p 像素（`use` 为假的像素不参与），
 * L 默认取格中心像素；中位数 < 均值且「最大 − 中位」>「中位 − 最小」取最小；中位数 > 均值且「最大 − 中位」<「中位 −
 * 最小」取最大；a、b 取中位数。一格没有可用像素时为 null。
 */
export function contrastDownscale(
  img: LabImage,
  cols: number,
  rows: number,
  patch: number,
  use?: (p: number) => boolean,
): (Lab | null)[] {
  const out: (Lab | null)[] = [];
  const bufL = new Float32Array(patch * patch);
  const bufA = new Float32Array(patch * patch);
  const bufB = new Float32Array(patch * patch);
  const center = (patch * patch) >> 1;
  for (let cy = 0; cy < rows; cy++)
    for (let cx = 0; cx < cols; cx++) {
      let n = 0;
      let sum = 0;
      let [lo, hi] = [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
      let mid: number | null = null;
      let k = 0;
      for (let y = cy * patch; y < (cy + 1) * patch; y++)
        for (let x = cx * patch; x < (cx + 1) * patch; x++, k++) {
          const p = y * img.width + x;
          if (use !== undefined && !use(p)) continue;
          const l = img.L[p] as number;
          if (k >= center && mid === null) mid = l;
          bufL[n] = l;
          bufA[n] = img.A[p] as number;
          bufB[n] = img.B[p] as number;
          n++;
          sum += l;
          if (l < lo) lo = l;
          if (l > hi) hi = l;
        }
      if (n === 0) {
        out.push(null);
        continue;
      }
      const mu = sum / n;
      const med = median(bufL, n);
      let l = mid ?? (bufL[n - 1] as number);
      if (med < mu && hi - med > med - lo) l = lo;
      else if (med > mu && hi - med < med - lo) l = hi;
      out.push([l, median(bufA, n), median(bufB, n)]);
    }
  return out;
}

/** 最近的调色板色序号（CIEDE2000，平局取序号小的）。 */
export function nearestPalette(lab: Lab): number {
  let best = 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  PALETTE_LAB.forEach((p, i) => {
    const d = deltaE2000(lab, p);
    if (d < bestDistance) {
      bestDistance = d;
      best = i;
    }
  });
  return best;
}

const keyOf = (i: number) => (PALETTE[i] as (typeof PALETTE)[number]).key;
const indexOfKey = new Map(PALETTE.map((c, i) => [c.key, i]));

/** 缺色的格（null）按读序反复向四邻借色，直到填满；全空是调用方的错误。 */
export function fillGaps(cells: (Lab | null)[], cols: number, rows: number): Lab[] {
  if (cells.every((c) => c === null)) throw new Error("fillGaps: every cell is empty");
  const out = [...cells];
  while (out.some((c) => c === null)) {
    const next = [...out];
    for (let y = 0; y < rows; y++)
      for (let x = 0; x < cols; x++) {
        if (out[y * cols + x] !== null) continue;
        for (const [dx, dy] of CROSS.slice(1)) {
          const nx = x + dx;
          const ny = y + dy;
          const near = nx >= 0 && ny >= 0 && nx < cols && ny < rows ? out[ny * cols + nx] : null;
          if (near !== null && near !== undefined) {
            next[y * cols + x] = near;
            break;
          }
        }
      }
    out.splice(0, out.length, ...next);
  }
  return out as Lab[];
}

/**
 * Zhang–Suen 细化（Zhang & Suen 1984）：把描边掩码削成 1 格宽的 8 连通骨架，保持连通与端点。掩码 1 为描边。
 */
export function thin(mask: Uint8Array, width: number, height: number): Uint8Array {
  const m = Uint8Array.from(mask);
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= width || y >= height ? 0 : (m[y * width + x] as number));
  for (let changed = true; changed; ) {
    changed = false;
    for (const pass of [0, 1]) {
      const remove: number[] = [];
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
          if (m[y * width + x] !== 1) continue;
          // P2..P9 顺时针，从正上方起。
          const n = [
            at(x, y - 1),
            at(x + 1, y - 1),
            at(x + 1, y),
            at(x + 1, y + 1),
            at(x, y + 1),
            at(x - 1, y + 1),
            at(x - 1, y),
            at(x - 1, y - 1),
          ] as const;
          const b = n.reduce<number>((s, v) => s + v, 0);
          if (b < 2 || b > 6) continue;
          let a = 0;
          for (let i = 0; i < 8; i++) if (n[i] === 0 && n[(i + 1) % 8] === 1) a++;
          if (a !== 1) continue;
          const [p2, , p4, , p6, , p8] = n;
          if (pass === 0 ? p2 * p4 * p6 !== 0 || p4 * p6 * p8 !== 0 : p2 * p4 * p8 !== 0 || p2 * p6 * p8 !== 0)
            continue;
          remove.push(y * width + x);
        }
      for (const p of remove) m[p] = 0;
      if (remove.length > 0) changed = true;
    }
  }
  return m;
}

/** 序号格 → 网格行。 */
const gridOf = (cells: ArrayLike<number>, cols: number, rows: number): Grid => ({
  width: cols,
  height: rows,
  rows: Array.from({ length: rows }, (_, y) =>
    Array.from({ length: cols }, (_, x) => keyOf(cells[y * cols + x] as number)).join(""),
  ),
});

/** 一格的原图平均色（保真分用）。 */
function cellMeans(img: LabImage, cols: number, rows: number, patch: number): Lab[] {
  const out: Lab[] = [];
  for (let cy = 0; cy < rows; cy++)
    for (let cx = 0; cx < cols; cx++) {
      let [l, a, b] = [0, 0, 0];
      for (let y = cy * patch; y < (cy + 1) * patch; y++)
        for (let x = cx * patch; x < (cx + 1) * patch; x++) {
          const p = y * img.width + x;
          l += img.L[p] as number;
          a += img.A[p] as number;
          b += img.B[p] as number;
        }
      const n = patch * patch;
      out.push([l / n, a / n, b / n]);
    }
  return out;
}

/** 把一张不透明插画的取景框像素化成 `cols × rows` 的网格。 */
export function pixelize(image: RgbaImage, frame: Frame, cols: number, rows: number, o: PixelizeOptions): Pixelized {
  const patch = o.patch;
  const work = resampleLab(image, frame, cols * patch, rows * patch);
  const { weight, localMedian } = expansionWeight(work, patch, Math.max(1, (patch >> 2) * 2));
  const palette = new Map<string, number>();
  const toPalette = (lab: Lab) => {
    const key = `${lab[0].toFixed(1)},${lab[1].toFixed(1)},${lab[2].toFixed(1)}`;
    let i = palette.get(key);
    if (i === undefined) {
      i = nearestPalette(lab);
      palette.set(key, i);
    }
    return i;
  };
  let grid: Grid;
  let outlineCells = 0;
  if (o.method === "expand") {
    const expanded = outlineExpansion(work, weight, o.thickness);
    const cells = contrastDownscale(expanded, cols, rows, patch) as Lab[];
    grid = mergeToN(gridOf(cells.map(toPalette), cols, rows), o.colors).grid;
  } else {
    const isLine = (p: number) =>
      (work.L[p] as number) <= o.line_lightness && (work.L[p] as number) <= (localMedian[p] as number) - 15;
    const mask = new Uint8Array(cols * rows);
    const lineLabs: Lab[] = [];
    for (let cy = 0; cy < rows; cy++)
      for (let cx = 0; cx < cols; cx++) {
        let n = 0;
        for (let y = cy * patch; y < (cy + 1) * patch; y++)
          for (let x = cx * patch; x < (cx + 1) * patch; x++) {
            const p = y * work.width + x;
            if (!isLine(p)) continue;
            n++;
            lineLabs.push([work.L[p] as number, work.A[p] as number, work.B[p] as number]);
          }
        if (n >= o.line_share * patch * patch) mask[cy * cols + cx] = 1;
      }
    const skeleton = thin(mask, cols, rows);
    const fill =
      o.method === "lines"
        ? fillGaps(
            contrastDownscale(work, cols, rows, patch, (p) => !isLine(p)),
            cols,
            rows,
          )
        : (contrastDownscale(outlineExpansion(work, weight, o.thickness), cols, rows, patch) as Lab[]);
    const fillGrid = mergeToN(gridOf(fill.map(toPalette), cols, rows), Math.max(1, o.colors - 1)).grid;
    const lineColor = lineLabs.length === 0 ? 0 : darkest(lineLabs);
    const cells = Int8Array.from(fillGrid.rows.join(""), (ch) => indexOfKey.get(ch) as number);
    for (let p = 0; p < cells.length; p++)
      if (skeleton[p] === 1) {
        cells[p] = lineColor;
        outlineCells++;
      }
    grid = mergeToN(gridOf(cells, cols, rows), o.colors).grid;
  }
  const means = cellMeans(work, cols, rows, patch);
  const flat = grid.rows.join("");
  let agree = 0;
  for (let p = 0; p < flat.length; p++)
    if (
      deltaE2000(means[p] as Lab, PALETTE_LAB[indexOfKey.get(flat[p] as string) as number] as Lab) <= FIDELITY_TOLERANCE
    )
      agree++;
  return { grid, fidelity: Math.round((agree / flat.length) * 1000) / 1000, outline_cells: outlineCells };
}

/** 线条像素的中位色映射到调色板（按 L 排序取中位那个像素）。 */
function darkest(labs: Lab[]): number {
  const sorted = [...labs].sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  return nearestPalette(sorted[sorted.length >> 1] as Lab);
}
