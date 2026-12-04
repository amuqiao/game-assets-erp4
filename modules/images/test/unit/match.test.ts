// images.match（ADR-0019 §16）的纯逻辑：预处理（灰底合成、最近邻放大、补成正方形）、输入校验、假匹配器与参数 schema。
import { AppError } from "@erp4/platform";
import { encodePng } from "@erp4/sdk/png";
import { describe, expect, test } from "vitest";
import {
  type ImageMatcher,
  MATCH_BACKGROUND,
  MATCH_IMAGE_SIDE_MAX,
  MATCH_SIDE,
  matchImage,
  squareForMatch,
} from "../../application/match.ts";
import { createFakeMatcher } from "../../infrastructure/fake-matcher.ts";
import { MatchParams } from "../../interface/jobs.ts";

/** w×h 的 RGBA 图，像素由 `at(x, y)` 给出。 */
const rgba = (width: number, height: number, at: (x: number, y: number) => readonly number[]) => {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data.set(at(x, y), (y * width + x) * 4);
  return { width, height, data };
};
const pixel = (img: { width: number; data: Uint8Array }, x: number, y: number) => [
  ...img.data.subarray((y * img.width + x) * 3, (y * img.width + x) * 3 + 3),
];
const base64 = (img: ReturnType<typeof rgba>) => Buffer.from(encodePng(img)).toString("base64");
const codeOf = async (work: Promise<unknown>) => {
  try {
    await work;
  } catch (error) {
    if (error instanceof AppError) return error.code;
    throw error;
  }
  throw new Error("expected a failure");
};

describe("squareForMatch", () => {
  test("nearest-neighbour integer scale up to the side, gray padding centred, the image never smoothed", () => {
    // 38×52 竖图：k = ⌊448 / 52⌋ = 8，304×416，补成 416 见方，左右各补 56。
    const img = rgba(38, 52, (x) => (x < 19 ? [255, 0, 0, 255] : [0, 0, 255, 255]));
    const out = squareForMatch(img);
    expect(out.width).toBe(416);
    expect(out.height).toBe(416);
    expect(out.width).toBeLessThanOrEqual(MATCH_SIDE);
    expect(pixel(out, 55, 200)).toEqual([MATCH_BACKGROUND, MATCH_BACKGROUND, MATCH_BACKGROUND]);
    expect(pixel(out, 56, 200)).toEqual([255, 0, 0]);
    expect(pixel(out, 56 + 19 * 8 - 1, 0)).toEqual([255, 0, 0]);
    expect(pixel(out, 56 + 19 * 8, 0)).toEqual([0, 0, 255]);
    expect(pixel(out, 56 + 304, 0)).toEqual([MATCH_BACKGROUND, MATCH_BACKGROUND, MATCH_BACKGROUND]);
    expect(new Set(Array.from({ length: out.width }, (_, x) => pixel(out, x, 100).join()))).toEqual(
      new Set([`${MATCH_BACKGROUND},${MATCH_BACKGROUND},${MATCH_BACKGROUND}`, "255,0,0", "0,0,255"]),
    );
  });

  test("transparent pixels become the gray background, half-transparent ones are blended", () => {
    const img = rgba(2, 1, (x) => (x === 0 ? [255, 255, 255, 0] : [255, 255, 255, 128]));
    const out = squareForMatch(img);
    expect(pixel(out, 0, out.height / 2)).toEqual([MATCH_BACKGROUND, MATCH_BACKGROUND, MATCH_BACKGROUND]);
    expect(pixel(out, out.width - 1, out.height / 2)).toEqual([192, 192, 192]);
  });

  test("an image already larger than the side is kept at scale 1", () => {
    const out = squareForMatch(rgba(500, 10, () => [1, 2, 3, 255]));
    expect(out.width).toBe(500);
    expect(pixel(out, 0, 245)).toEqual([1, 2, 3]);
  });
});

describe("matchImage", () => {
  const matcher = createFakeMatcher();
  const labels = ["a red circle", "a blue square", "a tree"];

  test("probabilities in label order, summing to 1, with the matcher's model", async () => {
    const result = await matchImage(matcher, { image: base64(rgba(4, 4, () => [9, 9, 9, 255])), labels });
    expect(result.model).toBe("fake-match");
    expect(result.probabilities).toHaveLength(3);
    expect(result.probabilities.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
    expect(await matchImage(matcher, { image: base64(rgba(4, 4, () => [9, 9, 9, 255])), labels })).toEqual(result);
  });

  test("not a PNG, or wider than the limit → IMAGE_MATCH_INPUT_INVALID", async () => {
    expect(await codeOf(matchImage(matcher, { image: Buffer.from("not a png").toString("base64"), labels }))).toBe(
      "IMAGE_MATCH_INPUT_INVALID",
    );
    const wide = base64(rgba(MATCH_IMAGE_SIDE_MAX + 1, 1, () => [0, 0, 0, 255]));
    expect(await codeOf(matchImage(matcher, { image: wide, labels }))).toBe("IMAGE_MATCH_INPUT_INVALID");
  });

  test("a matcher answering the wrong shape is a bug, not an input problem", async () => {
    const broken: ImageMatcher = { model: "broken", match: async () => [1] };
    await expect(matchImage(broken, { image: base64(rgba(2, 2, () => [0, 0, 0, 255])), labels })).rejects.toThrow(
      /returned 1 probabilities for 3 labels/,
    );
  });

  test("the fake matcher follows scripted scores", async () => {
    const scripted = createFakeMatcher({ scores: (_image, l) => l.map((_, i) => (i === 1 ? 3 : 1)) });
    const { probabilities } = await matchImage(scripted, { image: base64(rgba(2, 2, () => [0, 0, 0, 255])), labels });
    expect(probabilities).toEqual([0.2, 0.6, 0.2]);
  });
});

describe("MatchParams", () => {
  const image = base64(rgba(2, 2, () => [0, 0, 0, 255]));
  test("two to 64 distinct printable ASCII labels; the image is base64", () => {
    expect(MatchParams.safeParse({ image, labels: ["a", "b"] }).success).toBe(true);
    expect(MatchParams.safeParse({ image, labels: ["a"] }).success).toBe(false);
    expect(MatchParams.safeParse({ image, labels: ["a", "a"] }).success).toBe(false);
    expect(MatchParams.safeParse({ image, labels: ["a", "灯塔"] }).success).toBe(false);
    expect(MatchParams.safeParse({ image: "not base64!", labels: ["a", "b"] }).success).toBe(false);
  });
});
