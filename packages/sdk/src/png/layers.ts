// 着色分层（ADR-0042 §6、§12，M11 阶段 2a+）：出图把「要上色的部分」画成键色，工序按键色把一张图拆成三层，运行时只给
// 明暗层上色，细节与高光不变色。全部纯 TS、确定性。
// 着色约定（平台通用）：
// - `shade`：灰度明暗（RGB 同值），运行时乘以颜色；
// - `highlight`：白色，alpha 为强度，以滤色叠加在上色后的明暗层上；
// - `detail`：原色细节，正常盖在最上面。
// 合成：B = shade × 颜色；B' = B + (1 − B) × 高光；结果 = detail over B'（`composeLayers`）。
// 拆层（`splitKeyLayers`）：
// - 每个像素按与键色的色相距离和色度算键色权重 k（0–1，抗锯齿边缘是中间值）；
// - 键色部分按「明暗 s × 键色，再滤色高光 h」的模型反解：键色为 0 的通道就是 h，为 1 的通道满足 1 − (1 − s)(1 − h)；
// - s 按区域亮度上限归一（出图的键色常常不够亮），h 减去区域的高光底色；
// - 边缘像素看作 k × 键色部分 + (1 − k) × 细节：细节取原色去键色溢出（不留键色描边），键色部分由此反混合求出；
// - 层的 alpha：shade 与 highlight 只在 k > 0 处有，detail 为 (1 − k) × 原 alpha，合成后在 alpha = 1 处精确还原。
import { blankImage, type ProcessIdentity, type RgbaImage } from "./frames.ts";

export const KEY_SPLIT_PROCESS: ProcessIdentity = Object.freeze({ id: "key_split", version: 1 });

/** 可用的键色：六种纯色（各通道只有 0 或 255），反解明暗与高光要靠「为 0 的通道」读高光。 */
export const KEY_COLORS = ["#FF00FF", "#00FF00", "#0000FF", "#00FFFF", "#FF0000", "#FFFF00"] as const;
export type KeyColor = (typeof KEY_COLORS)[number];
export const DEFAULT_KEY_COLOR: KeyColor = "#FF00FF";

/** 拆层产出的层名，按在件里从上到下的顺序。 */
export const SHADE_LAYERS = ["shade", "detail", "highlight"] as const;

/** 键色权重的容差：色相差在 `hue_inner` 度以内算键色、超过 `hue_outer` 不算；色度（0–1）同理在两值间过渡。 */
export interface KeyTolerance {
  readonly hue_inner: number;
  readonly hue_outer: number;
  readonly chroma_min: number;
  readonly chroma_full: number;
}

export const DEFAULT_KEY_TOLERANCE: KeyTolerance = Object.freeze({
  hue_inner: 20,
  hue_outer: 45,
  chroma_min: 0.03,
  chroma_full: 0.1,
});

export type Rgb = readonly [number, number, number];

/** `#RRGGBB` → [0–255 × 3]；格式不对即抛错。 */
export function parseHexColor(hex: string): Rgb {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (match === null) throw new RangeError(`not a #RRGGBB color: ${hex}`);
  return [
    Number.parseInt(match[1] as string, 16),
    Number.parseInt(match[2] as string, 16),
    Number.parseInt(match[3] as string, 16),
  ];
}

/** 色相（度，0–360）；没有色度时为 null。 */
function hueOf(r: number, g: number, b: number): number | null {
  const max = Math.max(r, g, b);
  const chroma = max - Math.min(r, g, b);
  if (chroma === 0) return null;
  const h = max === r ? ((g - b) / chroma + 6) % 6 : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4;
  return h * 60;
}

const clamp255 = (value: number) => Math.round(Math.min(255, Math.max(0, value)));
const ramp = (value: number, from: number, to: number) => Math.min(1, Math.max(0, (value - from) / (to - from)));

/** 一个像素（0–255）属于键色的权重，0–1。 */
export function keyWeight(r: number, g: number, b: number, key: Rgb, tolerance: KeyTolerance = DEFAULT_KEY_TOLERANCE) {
  const hue = hueOf(r, g, b);
  if (hue === null) return 0;
  const keyHue = hueOf(key[0], key[1], key[2]) as number;
  const diff = Math.abs(hue - keyHue);
  const distance = Math.min(diff, 360 - diff);
  const byHue = 1 - ramp(distance, tolerance.hue_inner, tolerance.hue_outer);
  const byChroma = ramp((Math.max(r, g, b) - Math.min(r, g, b)) / 255, tolerance.chroma_min, tolerance.chroma_full);
  return byHue * byChroma;
}

export interface KeySplitReadings {
  /** 键色像素的占比（按权重与 alpha 计，0–1）。 */
  readonly key_share: number;
  /** detail 层里残留的键色量（按权重与 alpha 计，0–1）；越接近 0 越干净。 */
  readonly residual: number;
  /** 归一前键色区域的亮度上限（第 99 百分位，0–1）。 */
  readonly shade_max: number;
  /** 键色区域的高光底色（第 5 百分位，0–1），从高光里减去。 */
  readonly highlight_floor: number;
  /** 键色区域里有明显高光（> 0.1）的占比。 */
  readonly highlight_share: number;
}

export interface KeySplitResult {
  readonly shade: RgbaImage;
  readonly detail: RgbaImage;
  readonly highlight: RgbaImage;
  readonly readings: KeySplitReadings;
}

function percentile(values: number[], p: number, empty: number): number {
  if (values.length === 0) return empty;
  values.sort((a, b) => a - b);
  return values[Math.min(values.length - 1, Math.floor(p * (values.length - 1)))] as number;
}

function keyColorOf(hex: string): Rgb {
  if (!(KEY_COLORS as readonly string[]).includes(hex.toUpperCase()))
    throw new RangeError(`key color must be one of ${KEY_COLORS.join(", ")}: ${hex}`);
  return parseHexColor(hex);
}

/**
 * 去键色溢出：键色为 1 的通道里高出「键色为 0 的通道最大值」的共同部分就是溢出的键色，减掉它（绿幕去溢出的推广）。
 * 边缘像素的细节色取它，所以 detail 里不留键色。
 */
function despill(px: readonly number[], zero: readonly number[], one: readonly number[]): number[] {
  const excess = Math.min(...one.map((c) => px[c] as number)) - Math.max(...zero.map((c) => px[c] as number));
  return excess <= 0 ? [...px] : px.map((v, c) => (one.includes(c) ? v - excess : v));
}

/** 键色部分（0–255）反解出明暗 s 与高光 h（0–1）：为 0 的通道是 h，为 1 的通道 = 1 − (1 − s)(1 − h)。 */
function solveKey(px: readonly number[], zero: readonly number[], one: readonly number[]): [number, number] {
  const h = zero.reduce((sum, c) => sum + (px[c] as number) / 255, 0) / zero.length;
  const s = h >= 1 ? 1 : one.reduce((sum, c) => sum + 1 - (1 - (px[c] as number) / 255) / (1 - h), 0) / one.length;
  return [Math.min(1, Math.max(0, s)), Math.min(1, Math.max(0, h))];
}

/**
 * 按键色把图拆成 shade / detail / highlight 三层（同尺寸），并给出读数。边缘像素 P 看作 k × 键色部分 + (1 − k) × 细节：
 * 细节取 P 去键色溢出，键色部分 = (P − (1 − k) × 细节) / k，再从它反解明暗与高光。
 */
export function splitKeyLayers(
  image: RgbaImage,
  keyHex: string = DEFAULT_KEY_COLOR,
  tolerance: KeyTolerance = DEFAULT_KEY_TOLERANCE,
): KeySplitResult {
  const key = keyColorOf(keyHex);
  const zero = [0, 1, 2].filter((c) => key[c] === 0);
  const one = [0, 1, 2].filter((c) => key[c] === 255);
  const count = image.width * image.height;
  const k = new Float64Array(count);
  const s = new Float64Array(count);
  const h = new Float64Array(count);
  const detailRgb = new Uint8ClampedArray(count * 3);
  const solidS: number[] = [];
  const solidH: number[] = [];
  const d = image.data;
  for (let i = 0; i < count; i++) {
    if (d[i * 4 + 3] === 0) continue;
    const px = [d[i * 4] as number, d[i * 4 + 1] as number, d[i * 4 + 2] as number];
    const weight = keyWeight(px[0] as number, px[1] as number, px[2] as number, key, tolerance);
    if (weight === 0) {
      detailRgb.set(px, i * 3);
      continue;
    }
    const despilled = despill(px, zero, one);
    const keyed = px.map((v, c) => clamp255((v - (1 - weight) * (despilled[c] as number)) / weight));
    // 键色部分被截到 0–255 时，细节按截后的键色部分重新反混合，合回去仍是原色。
    if (weight < 1)
      detailRgb.set(
        px.map((v, c) => clamp255((v - weight * (keyed[c] as number)) / (1 - weight))),
        i * 3,
      );
    const [si, hi] = solveKey(keyed, zero, one);
    k[i] = weight;
    s[i] = si;
    h[i] = hi;
    if (weight >= 0.5) {
      solidS.push(si);
      solidH.push(hi);
    }
  }
  const shadeMax = Math.max(1 / 255, percentile([...solidS], 0.99, 1));
  const floor = Math.min(254 / 255, percentile([...solidH], 0.05, 0));
  const shadeLayer = blankImage(image.width, image.height);
  const detailLayer = blankImage(image.width, image.height);
  const highlightLayer = blankImage(image.width, image.height);
  let alphaSum = 0;
  let keySum = 0;
  let detailSum = 0;
  let residualSum = 0;
  let strongHighlights = 0;
  for (let i = 0; i < count; i++) {
    const a = d[i * 4 + 3] as number;
    if (a === 0) continue;
    const ki = k[i] as number;
    alphaSum += a;
    keySum += ki * a;
    const o = i * 4;
    if (ki > 0) {
      const sNorm = Math.min(1, (s[i] as number) / shadeMax);
      const hNorm = Math.max(0, ((h[i] as number) - floor) / (1 - floor));
      const v = Math.round(sNorm * 255);
      shadeLayer.data.set([v, v, v, a], o);
      highlightLayer.data.set([255, 255, 255, Math.round(hNorm * 255)], o);
      if (ki >= 0.5 && hNorm > 0.1) strongHighlights++;
    }
    if (ki < 1) {
      const [r, g, b] = [detailRgb[i * 3] as number, detailRgb[i * 3 + 1] as number, detailRgb[i * 3 + 2] as number];
      const da = Math.round((1 - ki) * a);
      detailLayer.data.set([r, g, b, da], o);
      detailSum += da;
      residualSum += keyWeight(r, g, b, key, tolerance) * da;
    }
  }
  return {
    shade: shadeLayer,
    detail: detailLayer,
    highlight: highlightLayer,
    readings: {
      key_share: alphaSum === 0 ? 0 : keySum / alphaSum,
      residual: detailSum === 0 ? 0 : residualSum / detailSum,
      shade_max: shadeMax,
      highlight_floor: floor,
      highlight_share: solidS.length === 0 ? 0 : strongHighlights / solidS.length,
    },
  };
}

/** 按着色约定合成三层：shade × 颜色 → 滤色高光 → detail 盖上（颜色 0–255）。 */
export function composeLayers(shade: RgbaImage, detail: RgbaImage, highlight: RgbaImage, color: Rgb): RgbaImage {
  const out = blankImage(shade.width, shade.height);
  for (let o = 0; o < out.data.length; o += 4) {
    const as = (shade.data[o + 3] as number) / 255;
    const ad = (detail.data[o + 3] as number) / 255;
    const hl = (highlight.data[o + 3] as number) / 255;
    const alpha = ad + as * (1 - ad);
    if (alpha === 0) continue;
    for (let c = 0; c < 3; c++) {
      const base = ((shade.data[o + c] as number) / 255) * ((color[c] as number) / 255);
      const lit = base + (1 - base) * hl;
      const value = (((detail.data[o + c] as number) / 255) * ad + lit * as * (1 - ad)) / alpha;
      out.data[o + c] = Math.round(value * 255);
    }
    out.data[o + 3] = Math.round(alpha * 255);
  }
  return out;
}

/** 同宽的几张图纵向叠成一张（层按行叠放）。 */
export function stackRows(rows: readonly RgbaImage[]): RgbaImage {
  const width = rows[0]?.width ?? 0;
  if (rows.some((r) => r.width !== width)) throw new RangeError("stackRows: rows differ in width");
  const out = blankImage(
    width,
    rows.reduce((sum, r) => sum + r.height, 0),
  );
  let offset = 0;
  for (const row of rows) {
    out.data.set(row.data, offset);
    offset += row.data.length;
  }
  return out;
}

/** 按行叠放的图里第 `index` 行（共 `count` 行，等高）。 */
export function rowOf(image: RgbaImage, count: number, index: number): RgbaImage {
  if (image.height % count !== 0) throw new RangeError(`height ${image.height} is not ${count} equal rows`);
  const height = image.height / count;
  const size = image.width * height * 4;
  return { width: image.width, height, data: image.data.slice(index * size, (index + 1) * size) };
}
