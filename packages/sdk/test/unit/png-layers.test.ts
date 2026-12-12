// 着色分层（ADR-0042 §6、§12）：按键色拆成 shade / detail / highlight，拆完按同一公式合回去误差在阈值内；抗锯齿边缘
// 反混合后 detail 里不留键色；黑色上色仍有高光；层按行叠放与取回。
import { describe, expect, test } from "vitest";
import {
  blankImage,
  composeLayers,
  keyWeight,
  parseHexColor,
  type RgbaImage,
  resizeRgba,
  rowOf,
  splitKeyLayers,
  stackRows,
  tintBase,
} from "../../src/png/index.ts";

const MAGENTA = parseHexColor("#FF00FF");
const pixel = (image: RgbaImage, x: number, y: number): number[] => [
  ...image.data.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 4),
];

/**
 * A 2× supersampled "car" downsampled by area average, so edges mix colors the way anti-aliasing does: a magenta body
 * shaded left to right (0.3 → 1) with a white glare band, a blue window, a yellow lamp, a black outline, on transparent.
 */
function car(): RgbaImage {
  const big = blankImage(128, 64);
  const set = (x: number, y: number, rgba: readonly number[]) => big.data.set(rgba, (y * big.width + x) * 4);
  for (let y = 8; y < 56; y++)
    for (let x = 8; x < 120; x++) {
      const outline = x < 11 || x >= 117 || y < 11 || y >= 53;
      if (outline) {
        set(x, y, [10, 10, 10, 255]);
        continue;
      }
      const s = 0.3 + (0.7 * (x - 11)) / 105;
      const h = y >= 20 && y < 26 ? 0.6 : 0;
      const body = [255 * (1 - (1 - s) * (1 - h)), 255 * h, 255 * (1 - (1 - s) * (1 - h))];
      const window = x >= 30 && x < 60 && y >= 30 && y < 45;
      const lamp = x >= 100 && x < 110 && y >= 40 && y < 48;
      set(x, y, [...(window ? [30, 60, 230] : lamp ? [250, 230, 40] : body.map(Math.round)), 255]);
    }
  return resizeRgba(big, 64, 32);
}

describe("splitKeyLayers", () => {
  test("splitting and composing back with the key color reproduces the image within a small error", () => {
    const image = car();
    // Exactness depends on how wide the hue ramp is (blends of the key and the blue window): fix a narrow one here.
    const { shade, detail, highlight, readings } = splitKeyLayers(image, "#FF00FF", {
      hue_inner: 20,
      hue_outer: 45,
      chroma_min: 0.03,
      chroma_full: 0.1,
    });
    const back = composeLayers(shade, detail, highlight, [255 * readings.shade_max, 0, 255 * readings.shade_max]);
    let total = 0;
    let worst = 0;
    let n = 0;
    for (let i = 0; i < image.data.length; i += 4) {
      if (image.data[i + 3] === 0) continue;
      for (let c = 0; c < 4; c++) {
        const e = Math.abs((image.data[i + c] as number) - (back.data[i + c] as number));
        total += e;
        worst = Math.max(worst, e);
        n++;
      }
    }
    expect(total / n).toBeLessThan(2);
    // Edge pixels trade exactness for despill (no key color left in detail), so the worst pixel is off by a little.
    expect(worst).toBeLessThanOrEqual(24);
    expect(readings.key_share).toBeGreaterThan(0.5);
    expect(readings.key_share).toBeLessThan(0.95);
    expect(readings.highlight_share).toBeGreaterThan(0.05);
  });

  test("anti-aliased edges are unmixed: no key color is left in the detail layer", () => {
    const { detail, readings } = splitKeyLayers(car());
    expect(readings.residual).toBeLessThan(0.01);
    for (let i = 0; i < detail.data.length; i += 4) {
      if ((detail.data[i + 3] as number) < 64) continue;
      const [r, g, b] = [detail.data[i], detail.data[i + 1], detail.data[i + 2]] as number[];
      expect(keyWeight(r as number, g as number, b as number, MAGENTA)).toBeLessThan(0.5);
    }
  });

  test("tinting recolors only the keyed part, and a black tint keeps its highlight", () => {
    const image = car();
    const { shade, detail, highlight } = splitKeyLayers(image);
    const black = composeLayers(shade, detail, highlight, [0, 0, 0]);
    const green = composeLayers(shade, detail, highlight, [0, 200, 0]);
    // The glare band (source rows 20–25 → 10–12) stays bright on a black body; plain body is black.
    expect(pixel(black, 50, 11)[0]).toBeGreaterThan(120);
    // A black body is not flat black: the shade lifts it (volume), and it stays neutral.
    const body = pixel(black, 40, 24);
    expect(body[0]).toBeLessThan(60);
    expect(new Set(body.slice(0, 3)).size).toBe(1);
    expect(pixel(black, 54, 16)[0]).toBeGreaterThan((pixel(black, 10, 16)[0] as number) + 20);
    // The window and the lamp keep their colors whatever the tint.
    expect(pixel(green, 22, 18)).toEqual(pixel(image, 22, 18));
    expect(pixel(black, 52, 21)).toEqual(pixel(image, 52, 21));
    expect(pixel(green, 40, 24)[1]).toBeGreaterThan(100);
    expect(pixel(green, 40, 24)[0]).toBe(0);
  });

  test("black and white tints leave no pink fringe where the key met other colors", () => {
    const { shade, detail, highlight, readings } = splitKeyLayers(car());
    expect(readings.residual).toBe(0);
    for (const color of [
      [0, 0, 0],
      [255, 255, 255],
    ] as const) {
      const out = composeLayers(shade, detail, highlight, color);
      for (let i = 0; i < out.data.length; i += 4) {
        if ((out.data[i + 3] as number) < 128) continue;
        const [r, g, b] = [out.data[i], out.data[i + 1], out.data[i + 2]] as number[];
        expect(Math.min(r as number, b as number) - (g as number)).toBeLessThanOrEqual(10);
      }
    }
  });

  test("tintBase: mid colors multiply; dark colors lift by the shade so volume shows; light colors dim a little", () => {
    expect(tintBase(0.5, [200, 100, 0]).map((v) => Math.round(v * 255))).toEqual([100, 50, 0]);
    const [lit, low] = [tintBase(1, [0, 0, 0])[0], tintBase(0.4, [0, 0, 0])[0]];
    expect(lit).toBeGreaterThan(0.1);
    expect(low).toBe(0);
    expect(tintBase(1, [255, 255, 255])[0]).toBeLessThan(1);
  });

  test("a rim-lit edge of the key surface whose hue drifted toward red still counts as key; pure red and blue do not", () => {
    // Renders light the key surface's rim warmer: hue about 335° (35° from magenta).
    expect(keyWeight(255, 60, 160, [255, 0, 255])).toBe(1);
    expect(keyWeight(255, 0, 0, [255, 0, 255])).toBe(0);
    expect(keyWeight(0, 0, 255, [255, 0, 255])).toBe(0);
  });

  test("the key color must be one of the six pure colors", () => {
    expect(() => splitKeyLayers(blankImage(1, 1), "#FE00FF")).toThrow(/key color/);
    expect(() => splitKeyLayers(blankImage(1, 1), "#00FF00")).not.toThrow();
  });
});

test("stackRows and rowOf: equal rows stacked top to bottom come back unchanged", () => {
  const rows = [0, 1, 2].map((n) => {
    const row = blankImage(3, 2);
    row.data.fill(n * 50 + 10);
    return row;
  });
  const stacked = stackRows(rows);
  expect([stacked.width, stacked.height]).toEqual([3, 6]);
  expect(rowOf(stacked, 3, 1)).toEqual(rows[1]);
  expect(() => rowOf(stacked, 4, 0)).toThrow(/equal rows/);
});
