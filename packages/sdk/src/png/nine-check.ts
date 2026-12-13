// 九宫格判定（ADR-0042 §12）：量源图四角的圆角半径与四边描边粗细，由此给出建议边距（边距 ≥ 圆角半径 + 描边），并对
// 「规整前边带残差超限」「规格边距小于量出的圆角（四角会被切到）」两类问题给出判定。纯 TS、确定性。
import {
  CONTENT_ALPHA_MIN,
  contentBox,
  cropImage,
  type NineSliceResult,
  type RgbaImage,
  type Slice,
} from "./frames.ts";

/** 规整前边带残差（0–255 的平均绝对偏差）的上限令牌：超过即判为问题（边带原本不均匀，拉伸会露馅）。 */
export const NINE_SLICE_RESIDUAL_MAX = 30;

/** 描边判定时，与描边起点颜色的最大通道差不超过它算同一条描边。 */
const OUTLINE_COLOR_TOLERANCE = 60;
/** 圆弧上对角线与角点的距离是半径的 `1 - √2/2`，反推半径用。 */
const DIAGONAL_RATIO = 1 - Math.SQRT1_2;

export interface NineSliceMeasure {
  /** 四角圆角半径（交付像素，按量出的源像素乘比例）：左上、右上、右下、左下。 */
  readonly corners: readonly [number, number, number, number];
  /** 四边描边粗细（交付像素）。 */
  readonly outline: Slice;
  /** 建议边距（交付像素）：每边 = ceil(相邻两角较大的半径 + 该边描边)。 */
  readonly suggested: Slice;
}

const alphaAt = (image: RgbaImage, x: number, y: number) => image.data[(y * image.width + x) * 4 + 3] as number;

/** 从角点沿对角线走到第一个内容像素的步数，反推圆角半径（源像素）；直角为 0。 */
function cornerRadius(image: RgbaImage, cx: number, cy: number): number {
  const [dx, dy] = [cx === 0 ? 1 : -1, cy === 0 ? 1 : -1];
  const limit = Math.min(image.width, image.height);
  for (let k = 0; k < limit; k++)
    if (alphaAt(image, cx + dx * k, cy + dy * k) >= CONTENT_ALPHA_MIN) return k === 0 ? 0 : k / DIAGONAL_RATIO;
  return limit;
}

/** 一条垂直于边的采样线上，从边向里第一个内容像素起、颜色与起点相近的连续像素数（源像素）。 */
function outlineAlong(image: RgbaImage, at: (i: number) => [number, number], length: number): number {
  let start = 0;
  while (start < length && alphaAt(image, ...at(start)) < CONTENT_ALPHA_MIN) start++;
  if (start >= length) return 0;
  const colorAt = (i: number) => {
    const [x, y] = at(i);
    const o = (y * image.width + x) * 4;
    return [image.data[o] as number, image.data[o + 1] as number, image.data[o + 2] as number];
  };
  const reference = colorAt(Math.min(length - 1, start + 2));
  let run = 0;
  for (let i = start; i < length; i++) {
    const c = colorAt(i);
    if (Math.max(...c.map((v, k) => Math.abs(v - (reference[k] as number)))) > OUTLINE_COLOR_TOLERANCE) break;
    run++;
  }
  return run;
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] as number;

/**
 * 量源图（先裁到内容框，透明留边不算）：圆角半径与描边粗细，按 `ratio`（交付像素 / 源像素）换成交付像素，给出建议边距。
 * 描边在每边中段 40% / 50% / 60% 三处各量一次，取中位数。
 */
export function measureNineSlice(source: RgbaImage, ratio: number): NineSliceMeasure {
  const box = contentBox(source);
  const image = box === null ? source : cropImage(source, box);
  const { width: w, height: h } = image;
  const radii = [
    cornerRadius(image, 0, 0),
    cornerRadius(image, w - 1, 0),
    cornerRadius(image, w - 1, h - 1),
    cornerRadius(image, 0, h - 1),
  ];
  const across = (fractions: number[], make: (p: number) => (i: number) => [number, number], length: number) =>
    median(fractions.map((f) => outlineAlong(image, make(f), length)));
  const fractions = [0.4, 0.5, 0.6];
  const outlineSource = {
    top: across(fractions, (f) => (i) => [Math.floor(f * (w - 1)), i], h),
    right: across(fractions, (f) => (i) => [w - 1 - i, Math.floor(f * (h - 1))], w),
    bottom: across(fractions, (f) => (i) => [Math.floor(f * (w - 1)), h - 1 - i], h),
    left: across(fractions, (f) => (i) => [i, Math.floor(f * (h - 1))], w),
  };
  const [tl, tr, br, bl] = radii as [number, number, number, number];
  const reach = {
    top: Math.max(tl, tr),
    right: Math.max(tr, br),
    bottom: Math.max(br, bl),
    left: Math.max(bl, tl),
  };
  const px = (v: number) => Math.round(v * ratio * 100) / 100;
  const outline: Slice = {
    top: px(outlineSource.top),
    right: px(outlineSource.right),
    bottom: px(outlineSource.bottom),
    left: px(outlineSource.left),
  };
  const suggest = (side: keyof Slice) => Math.ceil(px(reach[side]) + outline[side]);
  return {
    corners: [px(tl), px(tr), px(br), px(bl)],
    outline,
    suggested: { top: suggest("top"), right: suggest("right"), bottom: suggest("bottom"), left: suggest("left") },
  };
}

/** 判定：边带残差超限、规格边距小于量出的圆角（该边相邻两角较大的半径）。全部列出，空数组即通过。 */
export function nineSliceProblems(
  fitted: Pick<NineSliceResult, "residual">,
  measure: NineSliceMeasure,
  slice: Slice,
  residualMax: number = NINE_SLICE_RESIDUAL_MAX,
): string[] {
  const problems: string[] = [];
  const names = { top: "上", right: "右", bottom: "下", left: "左" } as const;
  const [tl, tr, br, bl] = measure.corners;
  const reach = { top: Math.max(tl, tr), right: Math.max(tr, br), bottom: Math.max(br, bl), left: Math.max(bl, tl) };
  for (const side of ["top", "right", "bottom", "left"] as const) {
    if (fitted.residual[side] > residualMax)
      problems.push(`${names[side]}边带残差 ${fitted.residual[side]} 超过上限 ${residualMax}`);
    if (slice[side] < Math.round(reach[side]))
      problems.push(
        `${names[side]}边距 ${slice[side]} 小于圆角半径 ${reach[side]}，四角会被切到（建议 ≥ ${measure.suggested[side]}）`,
      );
  }
  return problems;
}
