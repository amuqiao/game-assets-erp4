// Lanczos 放大（ADR-0042 §6）：平滑（不是最近邻的台阶）、保持纯色与尺寸、确定性、预乘 alpha 下透明边不发黑；PNG 解码与
// 编码的大图上限只在显式声明时放宽。
import { describe, expect, test } from "vitest";
import {
  blankImage,
  decodePng,
  encodePng,
  gridLayout,
  gridToStrip,
  PNG_LIMITS,
  PngError,
  type RgbaImage,
  resizeLanczos,
  resizeRgba,
} from "../../src/png/index.ts";

const gradient = (): RgbaImage => {
  const image = blankImage(4, 4);
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) image.data.set([x * 80, y * 80, 100, 255], (y * 4 + x) * 4);
  return image;
};

describe("resizeLanczos", () => {
  test("a flat color stays flat at any size (weights are normalized)", () => {
    const flat = blankImage(5, 5);
    for (let p = 0; p < 25; p++) flat.data.set([30, 140, 220, 255], p * 4);
    const out = resizeLanczos(flat, 17, 11);
    expect([out.width, out.height]).toEqual([17, 11]);
    for (let p = 0; p < 17 * 11; p++) expect([...out.data.subarray(p * 4, p * 4 + 4)]).toEqual([30, 140, 220, 255]);
  });

  test("upscaling interpolates: a gradient has more distinct values than the nearest-neighbour upscale", () => {
    const distinct = (image: RgbaImage) =>
      new Set(Array.from({ length: image.width }, (_, x) => image.data[x * 4])).size;
    expect(distinct(resizeLanczos(gradient(), 16, 16))).toBeGreaterThan(distinct(resizeRgba(gradient(), 16, 16)));
  });

  test("is deterministic and keeps transparent pixels from darkening colors", () => {
    const half = blankImage(2, 1);
    half.data.set([255, 0, 0, 255, 0, 0, 0, 0]);
    const [a, b] = [resizeLanczos(half, 8, 4), resizeLanczos(half, 8, 4)];
    expect(a.data).toEqual(b.data);
    for (let p = 0; p < a.width * a.height; p++) if (a.data[p * 4 + 3] === 255) expect(a.data[p * 4]).toBe(255);
  });

  test("rejects a non-positive target", () => {
    expect(() => resizeLanczos(gradient(), 0, 4)).toThrow(RangeError);
  });
});

describe("gridToStrip with a resampler", () => {
  test("an opaque single frame is resized by the given resampler", () => {
    const layout = gridLayout(1, 1, { width: 8, height: 8 });
    const source = blankImage(8, 8);
    for (let p = 0; p < 64; p++) source.data.set([(p % 8) * 30, 0, 0, 255], p * 4);
    const options = { frames: 1, frame_width: 16, frame_height: 16, alpha: false, padding: 0 };
    const area = gridToStrip(source, layout, options).strip;
    const smooth = gridToStrip(source, layout, { ...options, resample: resizeLanczos }).strip;
    expect(area.data).not.toEqual(smooth.data);
    expect([smooth.width, smooth.height]).toEqual([16, 16]);
  });
});

describe("large PNG limit", () => {
  const big = {
    width: PNG_LIMITS.maxDimension + 1,
    height: 2,
    data: new Uint8Array((PNG_LIMITS.maxDimension + 1) * 8),
  };

  test("the default limit refuses more than 2048 per side, an explicit option allows up to the ceiling", () => {
    expect(() => encodePng(big)).toThrow(RangeError);
    const bytes = encodePng({ ...big, max_dimension: PNG_LIMITS.largeDimension });
    expect(() => decodePng(bytes)).toThrow(PngError);
    expect(decodePng(bytes, { max_dimension: PNG_LIMITS.largeDimension }).width).toBe(big.width);
  });

  test("the option itself is capped", () => {
    expect(() => encodePng({ ...big, max_dimension: PNG_LIMITS.largeDimension + 1 })).toThrow(RangeError);
    const tiny = encodePng({ width: 1, height: 1, data: new Uint8Array(4) });
    expect(() => decodePng(tiny, { max_dimension: 99999 })).toThrow(RangeError);
  });
});
