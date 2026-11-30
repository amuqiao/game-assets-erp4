// 五个预设尺寸与挂在尺寸上的画作超参数（B2-0005 §2，R24–R26、R31，全部暂定）：格数、构图、生图画布、颜色区间、
// 单车上限 Smax。颜色区间的上限进提示词（P = 上限）并作画作阶段的合并停止值；下限是「颜色不足」的拒收线，也是
// 出关取 N 的尺寸下限（R31）。Smax 只用于画作属性 `accent_colors`；出关的列数与 Smax 用法归出关一侧。

/** 构图：`SUBJECT` 单主体留空（去背景、裁主体），`SCENE` 铺满场景（不去背景、取中心）。 */
export type Composition = "SUBJECT" | "SCENE";

export interface ArtSize {
  /** 预设键，如 `s17x18`。 */
  readonly key: string;
  /** 中文名，如「17×18」。 */
  readonly title: string;
  readonly width: number;
  readonly height: number;
  readonly composition: Composition;
  /** 生图画布（`images.generate` 的 `size`）。 */
  readonly canvas: "1024x1024" | "1024x1536";
  /** 颜色区间：上限进提示词并作画作阶段的合并停止值；低于下限拒收「颜色不足」。 */
  readonly colors: { readonly min: number; readonly max: number };
  /** 单车座位上限（暂定，R1、R26）。 */
  readonly smax: number;
}

const size = (
  width: number,
  height: number,
  composition: Composition,
  canvas: ArtSize["canvas"],
  colors: { min: number; max: number },
  smax: number,
): ArtSize => ({
  key: `s${width}x${height}`,
  title: `${width}×${height}`,
  width,
  height,
  composition,
  canvas,
  colors,
  smax,
});

/** 五个预设，从小到大。 */
export const ART_SIZES: readonly ArtSize[] = [
  size(17, 18, "SUBJECT", "1024x1024", { min: 2, max: 4 }, 15),
  size(24, 28, "SCENE", "1024x1024", { min: 4, max: 8 }, 24),
  size(30, 32, "SCENE", "1024x1024", { min: 6, max: 12 }, 32),
  size(38, 42, "SCENE", "1024x1024", { min: 8, max: 16 }, 40),
  size(38, 52, "SCENE", "1024x1536", { min: 10, max: 20 }, 45),
];

/** 预设键 → 预设；未知键是调用方的错误（参数已按枚举校验）。 */
export function artSizeByKey(key: string): ArtSize {
  const found = ART_SIZES.find((s) => s.key === key);
  if (found === undefined) throw new Error(`unknown artwork size ${key}`);
  return found;
}

/** 预设的中文说明（参数选项与报告用）。 */
export const artSizeTitle = (s: ArtSize): string =>
  `${s.title}，${s.composition === "SUBJECT" ? "单主体留空" : "铺满场景"}，${s.colors.min}–${s.colors.max} 色`;
