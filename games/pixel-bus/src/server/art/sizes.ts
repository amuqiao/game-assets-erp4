// 画作阶段看的预设尺寸（B2-0005 §2）：格数、颜色区间与 Smax 都取自共用的 `SIZE_PRESETS`（唯一来源，出关也读它），
// 这里只补画作独有的构图（17×18 单主体留空，其余铺满场景，由预设的 `fill` 推出）。颜色上限约束用色与合色；下限是
// 「颜色不足」的拒收线，也是出关取 N 的尺寸下限（R31）。Smax 在画作阶段只用于属性 `accent_colors` 与特征（按预设默认
// Smax，S4）。
import { SIZE_KEYS, SIZE_PRESETS, type SizeKey } from "../../shared/sizes.ts";

/** 构图：`SUBJECT` 单主体留空，`SCENE` 铺满场景。 */
export type Composition = "SUBJECT" | "SCENE";

export interface ArtSize {
  /** 预设键，如 `s17x18`。 */
  readonly key: SizeKey;
  /** 中文名，如「17×18」。 */
  readonly title: string;
  readonly width: number;
  readonly height: number;
  readonly composition: Composition;
  /** 颜色区间：低于下限拒收「颜色不足」。 */
  readonly colors: { readonly min: number; readonly max: number };
  /** 单车座位上限的预设默认值（R1、R26）。 */
  readonly smax: number;
}

const artSizeOf = (preset: (typeof SIZE_PRESETS)[number]): ArtSize => ({
  key: preset.key,
  title: `${preset.width}×${preset.height}`,
  width: preset.width,
  height: preset.height,
  composition: preset.fill === "sparse" ? "SUBJECT" : "SCENE",
  colors: preset.colors,
  smax: preset.seatCap,
});

/** 五个预设，从小到大。 */
export const ART_SIZES: readonly ArtSize[] = SIZE_PRESETS.map(artSizeOf);
/** 预设里最多的格数（平均区域面积等以珠计的量的上界）。 */
export const ART_CELLS_MAX = Math.max(...ART_SIZES.map((size) => size.width * size.height));

/** 预设键 → 预设；未知键是调用方的错误（参数已按枚举校验）。 */
export function artSizeByKey(key: string): ArtSize {
  const found = ART_SIZES.find((s) => s.key === key);
  if (found === undefined) throw new Error(`unknown artwork size ${key}`);
  return found;
}

/**
 * 这张画的构图（R60、R63）：`transparent` 开 = 单主体留空；关 = 铺满，不允许空格。不填按预设，17×18 开、其余关。
 * 前期上手关的大格子也可以开。
 */
export function withTransparent(size: ArtSize, transparent: boolean | undefined): ArtSize {
  const composition = transparent === undefined ? size.composition : transparent ? "SUBJECT" : "SCENE";
  return composition === size.composition ? size : { ...size, composition };
}

/** 预设的中文说明（参数选项用）：构图是不填透明开关时的默认。 */
export const artSizeTitle = (s: ArtSize): string =>
  `${s.title}，默认${s.composition === "SUBJECT" ? "透明留空" : "铺满"}，${s.colors.min}–${s.colors.max} 色`;

/** 所有工艺按登记的完整宽高组合生产，表单和能力矩阵共用。 */
export const ART_CRAFT_SIZES = {
  art_import: SIZE_KEYS,
  art_process: SIZE_KEYS,
  art_procedural: SIZE_KEYS,
  art_chibi: SIZE_KEYS,
  art_icon: SIZE_KEYS,
} as const;

/** 导入时可以选构图，程序画的构图由工艺约束。 */
export const IMPORT_COMPOSITION = {
  PRESET: "按尺寸默认",
  SUBJECT: "主体，可透明留空",
  SCENE: "场景，必须铺满",
} as const;
export type ImportComposition = keyof typeof IMPORT_COMPOSITION;
export function resolveArtSize(size: string, composition?: ImportComposition): ArtSize {
  const preset = artSizeByKey(size);
  return composition === undefined || composition === "PRESET"
    ? preset
    : withTransparent(preset, composition === "SUBJECT");
}
