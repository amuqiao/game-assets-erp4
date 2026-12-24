// 生图像素画还原成已知格数的网格（B2-0016 §7，两条 OpenAI 链路共用）。生图模型「画」像素画而不是按格重采样：格宽
// 在周期附近抖动（约 ±15%），整图固定格线会在某处漂半格、多出或丢掉一列。做法参照成熟实现：
//   - unfake（jenissimo/unfake.js，`detect/elastic.rs`）：按轴做边缘投影（相邻像素预乘 alpha 的 L1 差按列 / 行求和），
//     相邻像素各得一半（抗锯齿把一条边摊在两个像素上），按 P90 归一；在格界上做动态规划，格宽限在周期的一个区间内、
//     偏离周期按二次代价扣分，使格界落在边上；
//   - proper-pixel-art（KennethJAllen，`mesh.py`）：梯度投影峰吸附格线、两端格线不动；
//   - 取色同 unfake 的 `bound_spans`：每格四边内缩后取像素，映射到最近的调色板色取众数。
// 与它们不同处：格数是已知的（预设尺寸），不必先估周期——两端格界在框边 ±0.4 格内，相邻格宽限 [0.6, 1.4] 格。
// 纯函数、确定：同一张图同样的结果（固定遍历顺序与平局规则）。
import type { RgbaImage } from "@erp4/sdk/png";
import { EMPTY_CELL, PALETTE } from "../../../../shared/core/palette.ts";
import type { Grid, Labels, Rect } from "../../image.ts";

/** 两端格界离框边至多几格（中间格界只受间距限制）。 */
export const BOUND_WINDOW = 0.4;
/** 相邻格界的间距区间（以周期计）。 */
export const SPACING = { min: 0.6, max: 1.4 } as const;
/** 格宽偏离周期这么多（以周期计）扣的分，等于一条强边（P90 归一后为 1）的得分。 */
export const SLACK = 0.25;
/** 取色时每格四边各内缩的比例（同 unfake `bound_spans`）。 */
export const CELL_INSET = 0.2;

/** 一条轴的格界：`cells + 1` 个整数像素坐标（格 k 占 `[bounds[k], bounds[k+1])`），与边能量的命中。 */
export interface AxisFit {
  readonly bounds: readonly number[];
  /** 格界命中的边能量占全部边能量的比例（0–1）。 */
  readonly capture: number;
  /** 同样格数的等距格界命中的比例（对照：抖动越大，两者差越大）。 */
  readonly regular_capture: number;
}

/** 还原结果：网格（透明处为空格）、每格的调色板直方图（保真分用）与质量信号。 */
export interface Restored {
  readonly grid: Grid;
  /** `hist[cell × (调色板色数 + 1) + 序号]`，序号 = 调色板色数 表示透明 / 背景像素。只数内缩后的取色区。 */
  readonly hist: Int32Array;
  readonly x: AxisFit;
  readonly y: AxisFit;
  /** 格内杂色率：非空格里「不是众数色的取色像素」占比的平均（0 = 每格纯色）。 */
  readonly impurity: number;
  /** 杂色率超过一半的格占非空格的比例（格线错位或模型没画成格子的迹象）。 */
  readonly mixed_share: number;
  /** 框内两条轴的边能量（诊断用）。 */
  readonly edges: { readonly x: Float64Array; readonly y: Float64Array };
}

const SLOTS = PALETTE.length + 1;

/** 预乘 alpha 的 RGBA（透明像素的颜色不制造边）。 */
function premul(data: Uint8Array, o: number): [number, number, number, number] {
  const a = data[o + 3] as number;
  return [((data[o] as number) * a) / 255, ((data[o + 1] as number) * a) / 255, ((data[o + 2] as number) * a) / 255, a];
}

/**
 * 框内两条轴的边能量：`x[c]` 是框内第 c−1 列与第 c 列之间的格界（c = 0…w，两端为 0），`y` 同理。原值是相邻像素
 * L1 差之和；再给相邻格界一半（边摊在两个像素上时也算到），按内部格界的 P90 归一。
 */
export function edgeProfiles(image: RgbaImage, box: Rect): { readonly x: Float64Array; readonly y: Float64Array } {
  const rawX = new Float64Array(box.w + 1);
  const rawY = new Float64Array(box.h + 1);
  const { data, width } = image;
  for (let y = 0; y < box.h; y++)
    for (let x = 0; x < box.w; x++) {
      const o = ((box.y + y) * width + box.x + x) * 4;
      const p = premul(data, o);
      if (x > 0) {
        const q = premul(data, o - 4);
        rawX[x] = (rawX[x] as number) + l1(p, q);
      }
      if (y > 0) {
        const q = premul(data, o - width * 4);
        rawY[y] = (rawY[y] as number) + l1(p, q);
      }
    }
  return { x: normalizeEdges(rawX), y: normalizeEdges(rawY) };
}

const l1 = (a: readonly number[], b: readonly number[]) =>
  Math.abs((a[0] as number) - (b[0] as number)) +
  Math.abs((a[1] as number) - (b[1] as number)) +
  Math.abs((a[2] as number) - (b[2] as number)) +
  Math.abs((a[3] as number) - (b[3] as number));

function normalizeEdges(raw: Float64Array): Float64Array {
  const n = raw.length - 1;
  const out = new Float64Array(n + 1);
  for (let c = 1; c < n; c++) {
    const side = Math.max(raw[c - 1] as number, raw[c + 1] as number);
    out[c] = Math.max(raw[c] as number, 0.5 * side);
  }
  const inner = Array.from(out.subarray(1, n)).sort((a, b) => a - b);
  const p90 = Math.max(inner[Math.floor((inner.length * 9) / 10)] ?? 0, 1e-9);
  for (let c = 0; c <= n; c++) out[c] = (out[c] as number) / p90;
  return out;
}

/** 格界命中的边能量占比（两端格界不计）。 */
function captureOf(edges: Float64Array, bounds: readonly number[]): number {
  const n = edges.length - 1;
  let total = 0;
  for (let c = 1; c < n; c++) total += edges[c] as number;
  let hit = 0;
  for (const b of bounds) if (b > 0 && b < n) hit += edges[b] as number;
  return total > 0 ? hit / total : 0;
}

/**
 * 一条轴上把长 `len` 像素切成 `cells` 格（p = len / cells）：两端格界在 0 与 len 的 ±0.4p 内（夹在 [0, len] 里；框的
 * 边不一定是格界），相邻间距在 [0.6p, 1.4p]，中间格界不设离理想位置的窗口——格宽抖动累积起来是随机游走，几十格后
 * 会漂出半格以上（同 unfake 的弹性格线，只限间距）。最大化「格界上的边能量 − Σ λ·(间距 / p − 1)²」（λ = 1 / SLACK²）。
 */
export function fitAxis(edges: Float64Array, cells: number, slack = SLACK): AxisFit {
  const len = edges.length - 1;
  if (!Number.isInteger(cells) || cells < 1) throw new RangeError(`cells must be a positive integer, got ${cells}`);
  if (len < cells) throw new RangeError(`axis of ${len} px is shorter than ${cells} cells`);
  const p = len / cells;
  const lambda = 1 / slack ** 2;
  const end = Math.floor(BOUND_WINDOW * p);
  const minGap = Math.max(1, Math.ceil(SPACING.min * p));
  const maxGap = Math.max(minGap, Math.floor(SPACING.max * p));
  const penalty = Array.from({ length: maxGap + 1 }, (_, g) => lambda * (g / p - 1) ** 2);
  // score[i][pos]：第 i 条格界取 pos 时的最好得分；from 记前一条格界的位置。
  const scores: Float64Array[] = [];
  const from: Int32Array[] = [];
  for (let i = 0; i <= cells; i++) {
    const score = new Float64Array(len + 1).fill(Number.NEGATIVE_INFINITY);
    const back = new Int32Array(len + 1).fill(-1);
    const [lo, hi] = i === 0 ? [0, Math.min(end, len)] : i === cells ? [Math.max(0, len - end), len] : [1, len - 1];
    for (let pos = lo; pos <= hi; pos++) {
      const gain = pos > 0 && pos < len ? (edges[pos] as number) : 0;
      if (i === 0) {
        score[pos] = gain;
        continue;
      }
      const prev = scores[i - 1] as Float64Array;
      for (let g = minGap; g <= maxGap && g <= pos; g++) {
        const before = prev[pos - g] as number;
        if (before === Number.NEGATIVE_INFINITY) continue;
        const v = before - (penalty[g] as number) + gain;
        if (v > (score[pos] as number)) {
          score[pos] = v;
          back[pos] = pos - g;
        }
      }
    }
    scores.push(score);
    from.push(back);
  }
  const last = scores[cells] as Float64Array;
  let at = -1;
  for (let pos = 0; pos <= len; pos++)
    if (last[pos] !== Number.NEGATIVE_INFINITY && (at < 0 || (last[pos] as number) > (last[at] as number))) at = pos;
  if (at < 0) throw new Error(`no boundary path for ${cells} cells over ${len} px`);
  const bounds = new Array<number>(cells + 1);
  for (let i = cells; i >= 0; i--) {
    bounds[i] = at;
    at = (from[i] as Int32Array)[at] as number;
  }
  const regular = Array.from({ length: cells + 1 }, (_, i) => Math.round(i * p));
  return { bounds, capture: captureOf(edges, bounds), regular_capture: captureOf(edges, regular) };
}

/** 一格在一条轴上的取色像素范围 `[start, end)`（框内坐标）：四边各内缩 20%，内缩后没有像素时取中心像素。 */
function span(a: number, b: number): [number, number] {
  const size = b - a;
  const margin = Math.min(CELL_INSET * size, Math.max(0, (size - 1) / 2));
  const lo = Math.ceil(a + margin - 0.5 + 1e-9);
  const hi = Math.floor(b - margin - 0.5 - 1e-9);
  if (hi >= lo) return [lo, hi + 1];
  const center = Math.floor((a + b) / 2);
  return [center, center + 1];
}

/**
 * 把框 `box` 里的像素还原成 `cols × rows` 的网格。`labels` 是整张图每像素的类（-1 透明 / 背景，否则调色板序号，见
 * `labelImage`）；格界用 `image` 的边能量拟合。每格取色区里透明过半为空格，否则取众数色（平局取序号小的）。
 */
export function restoreGrid(
  image: RgbaImage,
  labels: Labels,
  box: Rect,
  cols: number,
  rows: number,
  slack = SLACK,
): Restored {
  if (labels.width !== image.width || labels.height !== image.height)
    throw new Error("labels do not match the image size");
  if (box.x < 0 || box.y < 0 || box.x + box.w > image.width || box.y + box.h > image.height)
    throw new RangeError(`box ${JSON.stringify(box)} is outside the ${image.width}x${image.height} image`);
  const edges = edgeProfiles(image, box);
  const x = fitAxis(edges.x, cols, slack);
  const y = fitAxis(edges.y, rows, slack);
  const hist = new Int32Array(cols * rows * SLOTS);
  const out: string[] = [];
  let [impuritySum, mixed, beads] = [0, 0, 0];
  for (let cy = 0; cy < rows; cy++) {
    const [ya, yb] = span(y.bounds[cy] as number, y.bounds[cy + 1] as number);
    let row = "";
    for (let cx = 0; cx < cols; cx++) {
      const [xa, xb] = span(x.bounds[cx] as number, x.bounds[cx + 1] as number);
      const base = (cy * cols + cx) * SLOTS;
      for (let py = ya; py < yb; py++)
        for (let px = xa; px < xb; px++) {
          const label = labels.labels[(box.y + py) * labels.width + box.x + px] as number;
          const slot = base + (label < 0 ? PALETTE.length : label);
          hist[slot] = (hist[slot] as number) + 1;
        }
      const total = (xb - xa) * (yb - ya);
      if ((hist[base + PALETTE.length] as number) * 2 > total) {
        row += EMPTY_CELL;
        continue;
      }
      let best = 0;
      for (let i = 1; i < PALETTE.length; i++) if ((hist[base + i] as number) > (hist[base + best] as number)) best = i;
      const impurity = 1 - (hist[base + best] as number) / total;
      impuritySum += impurity;
      if (impurity > 0.5) mixed += 1;
      beads += 1;
      row += (PALETTE[best] as (typeof PALETTE)[number]).key;
    }
    out.push(row);
  }
  return {
    grid: { width: cols, height: rows, rows: out },
    hist,
    x,
    y,
    impurity: beads === 0 ? 0 : impuritySum / beads,
    mixed_share: beads === 0 ? 0 : mixed / beads,
    edges,
  };
}

const KEY_INDEX = new Map(PALETTE.map((c, i) => [c.key, i]));

/**
 * 保真分：还原网格的非空格放到 `grid` 的 (`dx`, `dy`) 处后，取色像素（经 `recolor` 换成合并后的颜色）与最终格色
 * 一致的比例。只数非透明的取色像素。
 */
export function cellAgreement(
  restored: Pick<Restored, "grid" | "hist">,
  grid: Grid,
  recolor: readonly number[],
  dx = 0,
  dy = 0,
): number {
  const { width, height } = restored.grid;
  let [same, total] = [0, 0];
  for (let cy = 0; cy < height; cy++)
    for (let cx = 0; cx < width; cx++) {
      if ((restored.grid.rows[cy] as string)[cx] === EMPTY_CELL) continue;
      // 贴出画边被裁掉的格不计。
      if (cy + dy < 0 || cy + dy >= grid.height || cx + dx < 0 || cx + dx >= grid.width) continue;
      const want = KEY_INDEX.get((grid.rows[cy + dy] as string)[cx + dx] as string);
      if (want === undefined) throw new Error(`cell (${cx + dx},${cy + dy}) is not a bead`);
      const base = (cy * width + cx) * SLOTS;
      for (let i = 0; i < PALETTE.length; i++) {
        const n = restored.hist[base + i] as number;
        total += n;
        if (recolor[i] === want) same += n;
      }
    }
  return total === 0 ? 0 : same / total;
}

/**
 * 裁边：去掉四周近乎纯色的边条（模型常画的留白或画框外的底色），每边至多裁 `max` 比例。一行 / 一列的边能量低于
 * 全图中位数的 5% 视为纯色。
 */
export function trimBorders(image: RgbaImage, max = 0.1): Rect {
  const full: Rect = { x: 0, y: 0, w: image.width, h: image.height };
  const { data, width } = image;
  const lineEnergy = (horizontal: boolean, at: number): number => {
    let e = 0;
    const n = horizontal ? image.width : image.height;
    for (let k = 1; k < n; k++) {
      const [o, q] = horizontal
        ? [(at * width + k) * 4, (at * width + k - 1) * 4]
        : [(k * width + at) * 4, ((k - 1) * width + at) * 4];
      e += l1(premul(data, o), premul(data, q));
    }
    return e / n;
  };
  const rowsE = Array.from({ length: image.height }, (_, y) => lineEnergy(true, y));
  const colsE = Array.from({ length: image.width }, (_, x) => lineEnergy(false, x));
  const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] as number;
  const flat = 0.05 * Math.max(median(rowsE), median(colsE));
  const trim = (energy: number[]): [number, number] => {
    const limit = Math.floor(energy.length * max);
    let a = 0;
    while (a < limit && (energy[a] as number) <= flat) a++;
    let b = 0;
    while (b < limit && (energy[energy.length - 1 - b] as number) <= flat) b++;
    return [a, b];
  };
  const [top, bottom] = trim(rowsE);
  const [left, right] = trim(colsE);
  return { ...full, x: left, y: top, w: full.w - left - right, h: full.h - top - bottom };
}

/** 框内居中裁成 `cols : rows` 的宽高比（只裁不拉伸）。 */
export function aspectCrop(box: Rect, cols: number, rows: number): Rect {
  const h = Math.min(box.h, Math.round((box.w * rows) / cols));
  const w = Math.min(box.w, Math.round((h * cols) / rows));
  return { x: box.x + Math.floor((box.w - w) / 2), y: box.y + Math.floor((box.h - h) / 2), w, h };
}
