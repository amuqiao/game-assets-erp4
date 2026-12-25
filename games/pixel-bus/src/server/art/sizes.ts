// 画作阶段看的预设尺寸（B2-0005 §2）：格数、颜色区间与 Smax 都取自共用的 `SIZE_PRESETS`（唯一来源，出关也读它），
// 这里只补画作独有的两项：构图（17×18 单主体留空，其余铺满场景，由预设的 `fill` 推出）与生图画布。颜色上限
// 约束配方或用户指定的合色预算；下限是「颜色不足」的拒收线，也是出关取 N 的尺寸下限（R31）。Smax 在
// 画作阶段只用于属性 `accent_colors` 与特征（按预设默认 Smax，S4）。
import { SIZE_KEYS, SIZE_PRESETS, type SizeKey } from "../../shared/sizes.ts";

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
  /** 颜色区间：上限约束生图预算；低于下限拒收「颜色不足」。 */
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

const artSizeOf = (preset: (typeof SIZE_PRESETS)[number]): ArtSize => ({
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
/** 预设里最多的格数（平均区域面积等以珠计的量的上界）。 */
export const ART_CELLS_MAX = Math.max(...ART_SIZES.map((size) => size.width * size.height));

/** 预设键 → 预设；未知键是调用方的错误（参数已按枚举校验）。 */
export function artSizeByKey(key: string): ArtSize {
  const found = ART_SIZES.find((s) => s.key === key);
  if (found === undefined) throw new Error(`unknown artwork size ${key}`);
  return found;
}

/**
 * 这张画的构图（R60、R63）：`transparent` 开 = 单主体留空（生图要透明背景，去背景、按主体取景）；关 = 铺满（生图要
 * 不透明背景，模型画整张插画，整图取景）。不填按预设，17×18 开、其余关。前期上手关的大格子也可以开。
 */
export function withTransparent(size: ArtSize, transparent: boolean | undefined): ArtSize {
  const composition = transparent === undefined ? size.composition : transparent ? "SUBJECT" : "SCENE";
  return composition === size.composition ? size : { ...size, composition };
}

/** 预设的中文说明（参数选项用）：构图是不填透明开关时的默认。 */
export const artSizeTitle = (s: ArtSize): string =>
  `${s.title}，默认${s.composition === "SUBJECT" ? "透明留空" : "铺满"}，${s.colors.min}–${s.colors.max} 色`;

/** 按画幅给角色分色，保留一档可能新增的描边色和可见背景色。 */
export function layerPalette(size: ArtSize) {
  const compact = size.colors.max <= 6;
  const backgroundMin = compact ? 2 : 4;
  const spriteMax = size.colors.max - backgroundMin - 1;
  return {
    spriteMin: compact ? 2 : 4,
    spriteMax,
    spriteDefault: Math.min(12, spriteMax),
    backgroundMin,
    backgroundDefault: Math.min(10, size.colors.max),
  };
}

/** 本轮实验只验证主力画幅。 */
export const LAB_SIZES = ["s38x52"] as const;

/** 所有工艺按登记的完整宽高组合生产，表单和能力矩阵共用。 */
export const ART_CRAFT_SIZES = {
  art_lab_convert: LAB_SIZES,
  art_lab_perfect: LAB_SIZES,
  art_lab_pixeloe: LAB_SIZES,
  art_lab_reference: LAB_SIZES,
  art_lab_direct: LAB_SIZES,
  art_lab_refine: LAB_SIZES,
  art_lab_scene: LAB_SIZES,
  art_lab_instruct: LAB_SIZES,
  art_lab_bead: LAB_SIZES,
  art_lab_sketch: LAB_SIZES,
  art_lab_matrix: LAB_SIZES,
  art_import: SIZE_KEYS,
  art_pixel_openai: SIZE_KEYS,
  art_chibi: SIZE_KEYS,
  art_icon: SIZE_KEYS,
  art_procedural: SIZE_KEYS,
  sprite_openai: SIZE_KEYS,
  backdrop_openai: SIZE_KEYS,
  backdrop_procedural: SIZE_KEYS,
  art_compose: SIZE_KEYS,
  art_split_openai: SIZE_KEYS,
} as const;

/** 按原图像素导入可以选构图。分层工艺和合成成品的构图由工艺约束。 */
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
