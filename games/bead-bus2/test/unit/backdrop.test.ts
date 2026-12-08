// 背景件（B2-0017 §3、§4）：背景评估按区间判合格（区间可调，不锁值，只比相对）；`validate_content` 核对尺寸、铺满与读数。
import { describe, expect, test } from "vitest";
import { artworkPng } from "../../src/server/art/artwork-file.ts";
import { assessBackdrop, backdropAttributes, validateBackdropContent } from "../../src/server/art/backdrop.ts";
import { artSizeByKey } from "../../src/server/art/sizes.ts";
import { calmBackdropGrid, pixelArtGrid } from "./chains/pixel-openai/render.ts";

const size = artSizeByKey("s38x52");
const calm = () => calmBackdropGrid();
/** 黑格线 + 1–4 格碎色：吵的背景。 */
const noisy = () => pixelArtGrid(38, 52, 21n);

describe("backdrop assessment", () => {
  test("a calm close-lightness mosaic passes; a noisy picture with black lines does not and scores a larger loss", () => {
    const [a, b] = [assessBackdrop(calm(), 0.95), assessBackdrop(noisy(), 0.95)];
    expect(a.hit).toBe(true);
    expect(a.loss).toBe(0);
    expect(b.hit).toBe(false);
    expect(b.gaps.hard_edges).toBeGreaterThan(0);
    expect(b.loss).toBeGreaterThan(a.loss);
  });

  test("large flat areas are recorded, not judged: the sprite covers them, the artwork assessment decides", () => {
    // 上下两大块平色：平均区域面积很大。
    const flat = { width: 38, height: 52, rows: Array.from({ length: 52 }, (_, y) => (y < 26 ? "j" : "o").repeat(38)) };
    const a = assessBackdrop(flat, 0.95);
    expect(a.values.mean_region).toBeGreaterThan(assessBackdrop(calm(), 0.95).values.mean_region);
    expect(a.gaps.mean_region).toBe(0);
    expect(a.hit).toBe(true);
  });

  test("a low fidelity alone fails the backdrop", () => {
    expect(assessBackdrop(calm(), 0.1)).toMatchObject({ hit: false, gaps: { fidelity: expect.any(Number) } });
    expect(assessBackdrop(calm(), 0.1).gaps.fidelity).toBeGreaterThan(0);
  });
});

describe("backdrop validate_content", () => {
  const attrs = (grid = calm()) => backdropAttributes("a test room", size, grid, 0.95);

  test("the attributes it produces match the content", () => {
    expect(validateBackdropContent(artworkPng(calm()), attrs())).toEqual([]);
  });

  test("a wrong size, a hole, or a reading that is not the content's is refused", () => {
    expect(validateBackdropContent(artworkPng(calm()), { ...attrs(), size: "s30x32" })[0]).toMatch(/预设/);
    const holed = calm();
    holed.rows[0] = `.${holed.rows[0]?.slice(1)}`;
    expect(validateBackdropContent(artworkPng(holed), attrs())[0]).toMatch(/铺满/);
    expect(validateBackdropContent(artworkPng(calm()), { ...attrs(), hard_edges: 0.9 })[0]).toMatch(/hard_edges/);
    expect(validateBackdropContent(new Uint8Array([1, 2, 3]), attrs()).length).toBeGreaterThan(0);
  });
});
