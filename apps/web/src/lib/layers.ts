// 着色分层的合成（ADR-0042 §12，与 `@erp4/sdk/png` 的 `composeLayers`、`tintBase` 同一公式与参数）：B = 上色底色（中间色
// 为 shade × 颜色；深色改为以颜色为底按明暗做亮度偏移，看得出体积；浅色压低一点，高光才看得见）；B' = B + (1 − B) × 高光
// 强度（滤色，向白混合）；结果 = detail over B'。层都是 RGBA8，同尺寸。
export interface Pixels {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

export type Rgb = readonly [number, number, number];

/** 与 SDK `TINT` 相同的参数。 */
const TINT = { dark_below: 0.3, shade_ref: 0.7, lift: 0.55, light_above: 0.75, light_dim: 0.12 } as const;

/** 一个像素的上色底色（0–1）：`shade` 0–1，颜色 0–255。 */
export function tintBase(shade: number, color: Rgb): [number, number, number] {
  const lum = (0.299 * color[0] + 0.587 * color[1] + 0.114 * color[2]) / 255;
  const dark = Math.min(1, Math.max(0, (TINT.dark_below - lum) / TINT.dark_below));
  const light = Math.min(1, Math.max(0, (lum - TINT.light_above) / (1 - TINT.light_above)));
  return [0, 1, 2].map((c) => {
    const t = (color[c] as number) / 255;
    const multiplied = t * shade * (1 - TINT.light_dim * light);
    const lifted = Math.min(1, Math.max(0, t + (shade - TINT.shade_ref) * TINT.lift));
    return multiplied * (1 - dark) + lifted * dark;
  }) as [number, number, number];
}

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
    const tinted = tintBase((shade.data[o] as number) / 255, color);
    for (let c = 0; c < 3; c++) {
      const base = tinted[c] as number;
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
