// OpenAI 像素画两条链路共用的还原（B2-0016 §7）：按已知格线画出合成图（格宽抖动、抗锯齿、色偏、噪声），还原出的网格
// 与原网格一致率高、格界贴近真实格界；透明处为空格；确定。另测收尾、程序背景、合成描边与周期诊断。
import { describe, expect, test } from "vitest";
import { busyBackground } from "../../../../src/server/art/chains/pixel-openai/background.ts";
import { drawnCells, sceneLabels, tidy } from "../../../../src/server/art/chains/pixel-openai/pixel.ts";
import {
  aspectCrop,
  edgeProfiles,
  fitAxis,
  restoreGrid,
} from "../../../../src/server/art/chains/pixel-openai/restore.ts";
import { composeSprite, OUTLINE_KEY, spriteCells } from "../../../../src/server/art/chains/pixel-openai/sprite.ts";
import { lightness } from "../../../../src/server/art/process/index.ts";
import { artSizeByKey } from "../../../../src/server/art/sizes.ts";
import { PALETTE } from "../../../../src/shared/palette.ts";
import { gridAgreement, pixelArtGrid, renderFakeAi } from "./render.ts";

const S38 = artSizeByKey("s38x52");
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

  test("the period diagnosis finds about as many drawn columns as there are", () => {
    const cells = drawnCells(restored.edges.x) as number;
    expect(Math.abs(cells - 38)).toBeLessThan(4);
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

describe("tidy, background and composition", () => {
  test("tidy merges down to the color cap and keeps every cell a bead", () => {
    const truth = pixelArtGrid(38, 52, 9n, "jouqwltdfnsv");
    const out = tidy(truth, 7);
    expect(new Set(out.grid.rows.join("")).size).toBeLessThanOrEqual(7);
    expect(out.grid.rows.join("")).not.toContain(".");
  });

  test("the busy background is deterministic, full and avoids the subject colors as its base", () => {
    const a = busyBackground(38, 52, 42n, 0.5, ["d", "o"]);
    expect(busyBackground(38, 52, 42n, 0.5, ["d", "o"])).toEqual(a);
    expect(busyBackground(38, 52, 43n, 0.5, ["d", "o"]).rows).not.toEqual(a.rows);
    expect(a.rows).toHaveLength(52);
    const keys = new Set(PALETTE.map((c) => c.key));
    for (const row of a.rows) {
      expect(row).toHaveLength(38);
      for (const k of row) expect(keys.has(k)).toBe(true);
    }
    expect(["d", "o"]).not.toContain(a.colors[0]);
    expect(a.shapes).toBeGreaterThan(0);
  });

  test("composition rings a light subject with the outline color but does not thicken a dark edge", () => {
    const sprite = { width: 4, height: 3, rows: ["aaaa", "a..d", "dddd"] };
    const bg = Array.from({ length: 52 }, () => "t".repeat(38));
    const { grid, dx, dy } = composeSprite(sprite, bg, S38);
    const at = (x: number, y: number) => (grid.rows[y] as string)[x];
    // 上方只挨着深色描边：不补；下方挨着白色：补成描边色。
    expect(at(dx + 1, dy - 1)).toBe("t");
    expect(at(dx + 1, dy + 3)).toBe(OUTLINE_KEY);
    // 前景里的空格透出背景，挨着白格的补描边。
    expect(at(dx + 2, dy + 1)).toBe(OUTLINE_KEY);
    expect(lightness(OUTLINE_KEY)).toBeLessThan(35);
    expect(grid.rows.join("")).not.toContain(".");
  });

  test("the sprite keeps its aspect ratio and leaves a background margin", () => {
    const [cols, rows] = spriteCells({ w: 500, h: 1000 }, S38, 0.8);
    expect(Math.abs(cols / rows - 0.5)).toBeLessThan(0.05);
    expect(rows).toBeLessThanOrEqual(50);
    const [wide] = spriteCells({ w: 2000, h: 10 }, S38, 0.95);
    expect(wide).toBeLessThanOrEqual(36);
  });
});
