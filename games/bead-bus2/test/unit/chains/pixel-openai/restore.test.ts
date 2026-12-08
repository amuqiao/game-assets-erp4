// OpenAI 像素画两条链路共用的还原（B2-0016 §7）：按已知格线画出合成图（格宽抖动、抗锯齿、色偏、噪声），还原出的网格
// 与原网格一致率高、格界贴近真实格界；透明处为空格；确定。另测收尾。
import { describe, expect, test } from "vitest";
import { sceneLabels, tidy } from "../../../../src/server/art/chains/pixel-openai/pixel.ts";
import {
  aspectCrop,
  edgeProfiles,
  fitAxis,
  restoreGrid,
} from "../../../../src/server/art/chains/pixel-openai/restore.ts";
import { gridAgreement, pixelArtGrid, renderFakeAi } from "./render.ts";

const AI_LIKE = { scale: 12, jitter: 0.15, blur: 1, shift: 6, noise: 4, seed: 11n } as const;
const full = (image: { width: number; height: number }) => ({ x: 0, y: 0, w: image.width, h: image.height });

describe("restoreGrid on drawn pixel art (jittered cells, anti-aliasing, color shift)", () => {
  const truth = pixelArtGrid(38, 52, 3n);
  const { image, xBounds, yBounds } = renderFakeAi(truth, AI_LIKE);
  const restored = restoreGrid(image, sceneLabels(image), full(image), 38, 52);

  test("the restored grid agrees with the drawn grid on almost every cell, thin lines included", () => {
    expect(gridAgreement(restored.grid, truth)).toBeGreaterThan(0.97);
    // 1 格宽的竖线（第 4 列起每 9 列）整列都还原成描边色。
    const lineCells = truth.rows.flatMap((row, y) => [...row].map((k, x) => [k, (restored.grid.rows[y] as string)[x]]));
    const blacks = lineCells.filter(([k]) => k === "a");
    expect(blacks.filter(([, got]) => got === "a").length / blacks.length).toBeGreaterThan(0.97);
  });

  test("fitted boundaries sit on the drawn boundaries (within a pixel or two)", () => {
    const off = (fit: readonly number[], real: readonly number[]) =>
      Math.max(...fit.slice(1, -1).map((b, i) => Math.abs(b - (real[i + 1] as number))));
    expect(off(restored.x.bounds, xBounds)).toBeLessThanOrEqual(2);
    expect(off(restored.y.bounds, yBounds)).toBeLessThanOrEqual(2);
    expect(restored.x.capture).toBeGreaterThan(restored.x.regular_capture);
  });

  test("same image, same result", () => {
    const again = restoreGrid(image, sceneLabels(image), full(image), 38, 52);
    expect(again.grid).toEqual(restored.grid);
    expect(again.x.bounds).toEqual(restored.x.bounds);
  });
});

describe("restoreGrid edge cases", () => {
  test("transparent cells come back empty", () => {
    const truth = {
      width: 10,
      height: 8,
      rows: Array.from({ length: 8 }, (_, y) => (y < 2 ? ".........." : "..jjjooa..")),
    };
    const { image } = renderFakeAi(truth, { ...AI_LIKE, scale: 10 });
    const restored = restoreGrid(image, sceneLabels(image), full(image), 10, 8);
    expect(restored.grid.rows).toEqual(truth.rows);
  });

  test("an axis shorter than its cell count is refused", () => {
    expect(() => fitAxis(new Float64Array(5), 8)).toThrow(RangeError);
  });

  test("a box outside the image is refused", () => {
    const { image } = renderFakeAi(pixelArtGrid(6, 6, 1n), { ...AI_LIKE, scale: 6 });
    expect(() => restoreGrid(image, sceneLabels(image), { x: 1, y: 0, w: image.width, h: 10 }, 6, 6)).toThrow(
      RangeError,
    );
  });

  test("edge profiles are zero on the box ends and peak at (or a pixel beside) cell boundaries", () => {
    const { image, xBounds } = renderFakeAi(pixelArtGrid(12, 4, 5n), { ...AI_LIKE, blur: 0, noise: 0, shift: 0 });
    const { x } = edgeProfiles(image, full(image));
    expect(x[0]).toBe(0);
    expect(x[x.length - 1]).toBe(0);
    const top = [...x.keys()].sort((a, b) => (x[b] as number) - (x[a] as number)).slice(0, 5);
    for (const c of top) expect(Math.min(...xBounds.map((b) => Math.abs(b - c)))).toBeLessThanOrEqual(1);
  });

  test("aspect crop keeps the center and the target ratio", () => {
    const box = aspectCrop({ x: 0, y: 0, w: 1024, h: 1536 }, 38, 52);
    expect(box.w).toBe(1024);
    expect(Math.abs(box.h / box.w - 52 / 38)).toBeLessThan(0.01);
    expect(box.y).toBe(Math.floor((1536 - box.h) / 2));
  });
});

describe("tidy", () => {
  test("tidy merges down to the color cap and keeps every cell a bead", () => {
    const truth = pixelArtGrid(38, 52, 9n, "jouqwltdfnsv");
    const out = tidy(truth, 7);
    expect(new Set(out.grid.rows.join("")).size).toBeLessThanOrEqual(7);
    expect(out.grid.rows.join("")).not.toContain(".");
  });
});
