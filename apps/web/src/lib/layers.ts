// 着色分层的合成（ADR-0042 §12，与 `@erp4/sdk/png` 的 `composeLayers` 同一公式）：B = shade × 颜色；B' = B + (1 − B) ×
// 高光强度（滤色）；结果 = detail over B'。层都是 RGBA8，同尺寸。
export interface Pixels {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

export type Rgb = readonly [number, number, number];

/** 把合成结果写进 `out`（同尺寸）。 */
export function composeInto(out: Uint8ClampedArray, shade: Pixels, detail: Pixels, highlight: Pixels, color: Rgb) {
  for (let o = 0; o < out.length; o += 4) {
    const as = (shade.data[o + 3] as number) / 255;
    const ad = (detail.data[o + 3] as number) / 255;
    const hl = (highlight.data[o + 3] as number) / 255;
    const alpha = ad + as * (1 - ad);
    if (alpha === 0) {
      out.fill(0, o, o + 4);
      continue;
    }
    for (let c = 0; c < 3; c++) {
      const base = ((shade.data[o + c] as number) / 255) * ((color[c] as number) / 255);
      const lit = base + (1 - base) * hl;
      out[o + c] = Math.round(((((detail.data[o + c] as number) / 255) * ad + lit * as * (1 - ad)) / alpha) * 255);
    }
    out[o + 3] = Math.round(alpha * 255);
  }
}

/** `#rrggbb` → [r, g, b]。 */
export function hexToRgb(hex: string): Rgb {
  const n = Number.parseInt(hex.replace("#", "").slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** 一张按行叠放 `count` 层的图里第 `index` 层（等高）。 */
export function layerOf(atlas: Pixels, count: number, index: number): Pixels {
  const height = atlas.height / count;
  const size = atlas.width * height * 4;
  return { width: atlas.width, height, data: atlas.data.subarray(index * size, (index + 1) * size) };
}
