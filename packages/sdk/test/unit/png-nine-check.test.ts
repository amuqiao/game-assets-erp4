// 九宫格判定（ADR-0042 §12）：圆角半径与描边的量法、建议边距、残差超限与边距小于圆角的问题。
import { describe, expect, test } from "vitest";
import {
  blankImage,
  measureNineSlice,
  NINE_SLICE_RESIDUAL_MAX,
  nineSliceFit,
  nineSliceProblems,
  type RgbaImage,
} from "../../src/png/index.ts";

/** 圆角矩形：半径 `r`、描边 `stroke`（深色），内部浅色，圆外透明。 */
function roundedPanel(size: number, r: number, stroke: number): RgbaImage {
  const image = blankImage(size, size);
  const inside = (x: number, y: number, inset: number) => {
    const [cx, cy] = [Math.min(Math.max(x + 0.5, r), size - r), Math.min(Math.max(y + 0.5, r), size - r)];
    const [dx, dy] = [x + 0.5 - cx, y + 0.5 - cy];
    const edge = Math.min(x + 0.5, y + 0.5, size - x - 0.5, size - y - 0.5);
    return dx * dx + dy * dy <= (r - inset) * (r - inset) && edge >= inset;
  };
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      if (!inside(x, y, 0)) continue;
      image.data.set(inside(x, y, stroke) ? [240, 220, 120, 255] : [40, 30, 20, 255], (y * size + x) * 4);
    }
  return image;
}

describe("measureNineSlice", () => {
  test("measures the corner radius and outline, and suggests a margin at least radius + outline", () => {
    const m = measureNineSlice(roundedPanel(200, 40, 6), 1);
    for (const c of m.corners) expect(Math.abs(c - 40)).toBeLessThanOrEqual(6);
    for (const side of ["top", "right", "bottom", "left"] as const) {
      expect(Math.abs(m.outline[side] - 6)).toBeLessThanOrEqual(1);
      expect(m.suggested[side]).toBeGreaterThanOrEqual(m.corners[0] + m.outline[side] - 1);
    }
  });

  test("scales to delivery pixels and ignores transparent padding", () => {
    const padded = blankImage(300, 300);
    const panel = roundedPanel(200, 40, 6);
    for (let y = 0; y < 200; y++)
      padded.data.set(panel.data.subarray(y * 800, (y + 1) * 800), ((y + 50) * 300 + 50) * 4);
    const [full, half] = [measureNineSlice(panel, 1), measureNineSlice(padded, 0.5)];
    expect(half.corners[0]).toBeCloseTo(full.corners[0] / 2, 0);
  });

  test("a square-cornered opaque image measures radius 0", () => {
    const flat = blankImage(50, 50);
    flat.data.fill(255);
    expect(measureNineSlice(flat, 1).corners).toEqual([0, 0, 0, 0]);
  });
});

describe("nineSliceProblems", () => {
  const panel = roundedPanel(200, 40, 6);
  const measure = measureNineSlice(panel, 1);
  const calm = { residual: { top: 1, right: 1, bottom: 1, left: 1 } };

  test("passes with a margin at the suggestion and low residual", () => {
    expect(nineSliceProblems(calm, measure, measure.suggested)).toEqual([]);
  });

  test("flags a margin smaller than the measured corner (corner would be cut)", () => {
    const problems = nineSliceProblems(calm, measure, { top: 10, right: 10, bottom: 10, left: 10 });
    expect(problems).toHaveLength(4);
    expect(problems[0]).toContain("四角会被切到");
  });

  test("flags residual above the limit, and the limit is injectable", () => {
    const noisy = { residual: { top: NINE_SLICE_RESIDUAL_MAX + 1, right: 0, bottom: 0, left: 0 } };
    expect(nineSliceProblems(noisy, measure, measure.suggested)).toHaveLength(1);
    expect(nineSliceProblems(noisy, measure, measure.suggested, NINE_SLICE_RESIDUAL_MAX + 2)).toEqual([]);
  });

  test("works on a real fit result", () => {
    const fitted = nineSliceFit(panel, 100, 100, { top: 20, right: 20, bottom: 20, left: 20 });
    const m = measureNineSlice(panel, fitted.scale);
    expect(nineSliceProblems(fitted, m, { top: 1, right: 1, bottom: 1, left: 1 }).length).toBeGreaterThan(0);
  });
});
