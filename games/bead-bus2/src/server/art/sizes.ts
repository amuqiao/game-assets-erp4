// 画作阶段看的预设尺寸（B2-0005 §2）：格数、颜色区间与 Smax 都取自共用的 `SIZE_PRESETS`（唯一来源，出关也读它），
// 这里只补画作独有的两项：构图（17×18 单主体留空，其余铺满场景，由预设的 `fill` 推出）与生图画布。颜色区间的上限进
// 提示词（P = 上限）并作画作阶段的合并停止值；下限是「颜色不足」的拒收线，也是出关取 N 的尺寸下限（R31）。Smax 在
// 画作阶段只用于属性 `accent_colors` 与特征（按预设默认 Smax，S4）。
import { SIZE_PRESETS, type SizeKey, type SizePreset } from "../../shared/sizes.ts";

/** 构图：`SUBJECT` 单主体留空（去背景、裁主体），`SCENE` 铺满场景（不去背景、取中心）。 */
export type Composition = "SUBJECT" | "SCENE";

export interface ArtSize {
  /** 预设键，如 `s17x18`。 */
  readonly key: SizeKey;
  /** 中文名，如「17×18」。 */
  readonly title: string;
  readonly width: number;
  readonly height: number;
  readonly composition: Composition;
  /** 生图画布（`images.generate` 的 `size`）。 */
  readonly canvas: "1024x1024" | "1024x1536";
  /** 颜色区间：上限进提示词并作画作阶段的合并停止值；低于下限拒收「颜色不足」。 */
  readonly colors: { readonly min: number; readonly max: number };
  /** 单车座位上限的预设默认值（R1、R26）。 */
  readonly smax: number;
}

/** 生图画布按预设的宽高比：只有 38×52 用竖版。 */
const CANVAS: Readonly<Record<SizeKey, ArtSize["canvas"]>> = {
  s17x18: "1024x1024",
  s24x28: "1024x1024",
  s30x32: "1024x1024",
  s38x42: "1024x1024",
  s38x52: "1024x1536",
};

const artSizeOf = (preset: SizePreset): ArtSize => ({
  key: preset.key,
  title: `${preset.width}×${preset.height}`,
  width: preset.width,
  height: preset.height,
  composition: preset.fill === "sparse" ? "SUBJECT" : "SCENE",
  canvas: CANVAS[preset.key],
  colors: preset.colors,
  smax: preset.seatCap,
});

/** 五个预设，从小到大。 */
export const ART_SIZES: readonly ArtSize[] = SIZE_PRESETS.map(artSizeOf);

/** 预设键 → 预设；未知键是调用方的错误（参数已按枚举校验）。 */
export function artSizeByKey(key: string): ArtSize {
  const found = ART_SIZES.find((s) => s.key === key);
  if (found === undefined) throw new Error(`unknown artwork size ${key}`);
  return found;
}

/**
 * 这张画的构图（R60、R63）：`transparent` 开 = 单主体留空，关 = 铺满（模型只画前景，空格由程序补纹路）；生图都要透明
 * 背景。不填按预设，17×18 开、其余关。前期上手关的大格子也可以开。
 */
export function withTransparent(size: ArtSize, transparent: boolean | undefined): ArtSize {
  const composition = transparent === undefined ? size.composition : transparent ? "SUBJECT" : "SCENE";
  return composition === size.composition ? size : { ...size, composition };
}

/** 纹路占的色数下限（与 `BACKDROP_COLORS.min` 一致，B2-0005 §4.3）。 */
const BACKDROP_RESERVE = 2;

/**
 * 提示词色数 P 的区间（B2-0005 §3.6）：留空即该尺寸的颜色区间；铺满时 P 只管前景，纹路另占 2–3 色，所以是
 * [max(2, 下限 − 2), 上限 − 2]。
 */
export function promptColorRange(size: ArtSize): { readonly min: number; readonly max: number } {
  const { min, max } = size.colors;
  return size.composition === "SUBJECT"
    ? size.colors
    : { min: Math.max(2, min - BACKDROP_RESERVE), max: max - BACKDROP_RESERVE };
}

/** 预设的中文说明（参数选项用）：构图是不填透明开关时的默认。 */
export const artSizeTitle = (s: ArtSize): string =>
  `${s.title}，默认${s.composition === "SUBJECT" ? "透明留空" : "铺满"}，${s.colors.min}–${s.colors.max} 色`;
