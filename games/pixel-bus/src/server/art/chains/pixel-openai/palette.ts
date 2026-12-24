import type { ImageKey } from "../../../card/index.ts";
import { artSizeByKey, layerPalette } from "../../sizes.ts";

/** 参数受理与单张、批量使用同一画幅预算，禁止付费后才发现配色越界。 */
export function paidPaletteIssue(image: ImageKey, sizeKey: string, colors: number | undefined): string | null {
  if (colors === undefined) return null;
  const size = artSizeByKey(sizeKey);
  const layer = layerPalette(size);
  const min = image === "sprite" ? layer.spriteMin : image === "backdrop" ? layer.backgroundMin : size.colors.min;
  const max = image === "sprite" ? layer.spriteMax : size.colors.max;
  return colors < min || colors > max ? `颜色上限须在 ${size.title} 的 ${min}–${max} 色范围内` : null;
}
