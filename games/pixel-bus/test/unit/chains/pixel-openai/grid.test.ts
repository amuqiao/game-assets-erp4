// 按画面网格还原（B2-0017 §2）：画布网格（2:3 画布上的 38×52 是 38×57）；模型画的方块与网格要求一样大时按预设格数还原；
// 画细了（在下限内）按自带格数还原再居中裁；太细、太粗不成候选。阈值是可调常量，用例按它们取在区间内外的倍数，不锁值。
import { describe, expect, test } from "vitest";
import {
  BACKDROP_COARSE_LIMIT,
  COARSE_LIMIT,
  canvasGrid,
  FINE_LIMIT,
  gridSentence,
  restoreOnGrid,
} from "../../../../src/server/art/chains/pixel-openai/grid.ts";
import { sceneLabels, spriteLabels } from "../../../../src/server/art/chains/pixel-openai/pixel.ts";
import { aspectCrop } from "../../../../src/server/art/chains/pixel-openai/restore.ts";
import { artSizeByKey } from "../../../../src/server/art/sizes.ts";
import { EMPTY_CELL, PALETTE } from "../../../../src/shared/core/palette.ts";
import { gridAgreement, outlinedSpriteGrid, pixelArtGrid, renderFakeAi } from "./render.ts";

const S38 = artSizeByKey("s38x52");
const AI_LIKE = { scale: 10, jitter: 0.1, blur: 1, shift: 4, noise: 2, seed: 3n } as const;

/** 把 cols×rows 的真网格按每格 `scale` 像素画出来，取景框是整张裁成预设宽高比。 */
function restoreDrawn(cols: number, rows: number, kind: "whole" | "backdrop" = "whole", scale: number = AI_LIKE.scale) {
  const truth = pixelArtGrid(cols, rows, 17n);
  const { image } = renderFakeAi(truth, { ...AI_LIKE, scale });
  const frame = aspectCrop({ x: 0, y: 0, w: image.width, h: image.height }, S38.width, S38.height);
  return { truth, result: restoreOnGrid(image, sceneLabels(image), frame, frame, S38, S38.colors.max, kind) };
}

describe("restoreOnGrid", () => {
  test("the canvas grid of 38×52 on a 2:3 canvas is 38 columns by 57 rows", () => {
    expect(canvasGrid(S38)).toEqual({ cols: 38, rows: 57 });
  });

  test("blocks as large as the grid asks: restored at the preset counts, close to the drawn grid", () => {
    const { truth, result } = restoreDrawn(38, 52);
    if (!result.ok) throw new Error(result.problem);
    expect([result.cols, result.rows, result.left, result.top]).toEqual([38, 52, 0, 0]);
    expect(gridAgreement(result.grid, truth)).toBeGreaterThan(0.9);
    expect(result.fidelity).toBeGreaterThan(0.9);
  });

  test("blocks a little finer than the grid: restored at the drawn counts, then the middle is cropped", () => {
    // 只有少量溢出时按原格裁边，避免重采样。
    const ratio = 0.95;
    const cols = Math.round(38 / ratio);
    const rows = Math.round(cols * (52 / 38));
    const { truth, result } = restoreDrawn(cols, rows);
    if (!result.ok) throw new Error(result.problem);
    expect(result.cols).toBeGreaterThan(38);
    expect([result.grid.width, result.grid.height]).toEqual([38, 52]);
    const middle = {
      width: 38,
      height: 52,
      rows: truth.rows.slice(result.top, result.top + 52).map((r) => r.slice(result.left, result.left + 38)),
    };
    expect(gridAgreement(result.grid, middle)).toBeGreaterThan(0.85);
  });

  // 判定只看「量出的格距 ÷ 网格要求的格距」，与放大倍数无关：太细、太粗各用格宽 4、6 像素的小图（整图要几十万像素）。
  test("blocks much finer than the grid are not candidates", () => {
    const fine = Math.round(38 / (FINE_LIMIT * 0.85));
    const tooFine = restoreDrawn(fine, Math.round(fine * (52 / 38)), undefined, 4).result;
    expect(tooFine).toMatchObject({ ok: false, problem: expect.stringContaining("太细") });
  });

  test("blocks much coarser than the grid are not candidates", () => {
    const coarse = Math.round(38 / (COARSE_LIMIT * 1.15));
    const tooCoarse = restoreDrawn(coarse, Math.round(coarse * (52 / 38)), undefined, 6).result;
    expect(tooCoarse).toMatchObject({ ok: false, problem: expect.stringContaining("太粗") });
  });

  test("a backdrop takes coarser blocks: restored at the preset counts", () => {
    // 方块与网格之比取在 (COARSE_LIMIT, BACKDROP_COARSE_LIMIT) 的中间。
    const coarse = Math.round(38 / ((COARSE_LIMIT + BACKDROP_COARSE_LIMIT) / 2));
    const rows = Math.round(coarse * (52 / 38));
    expect(restoreDrawn(coarse, rows, undefined, 6).result.ok).toBe(false);
    const { result } = restoreDrawn(coarse, rows, "backdrop", 6);
    if (!result.ok) throw new Error(result.problem);
    expect([result.grid.width, result.grid.height, result.left, result.top]).toEqual([38, 52, 0, 0]);
  });
});

test("a small scene never commissions more colours than can land", async () => {
  const { PIXEL_OPENAI_CHAIN } = await import("../../../../src/server/art/chains/pixel-openai/pixel-art.ts");
  const small = artSizeByKey("s24x28");
  expect(() => PIXEL_OPENAI_CHAIN.draft.draft({ size: small.key, colors: S38.colors.max }, 5)).toThrow(/颜色上限/);
  const { drafted } = PIXEL_OPENAI_CHAIN.draft.draft({ size: small.key }, 5);
  expect(drafted.colors).toBeLessThanOrEqual(small.colors.max);
});

test("a double-density drawing with a clear majority in each bead keeps its outline", () => {
  const source = pixelArtGrid(38, 52, 17n);
  // 两倍格距的格子中，少数格的四分之一是明暗细节。只可取原格有证据的颜色。
  const fine = {
    width: 76,
    height: 104,
    rows: Array.from({ length: 104 }, (_, y) =>
      Array.from({ length: 76 }, (_, x) =>
        y % 2 === 0 && x % 2 === 0 && ((x * 7 + y * 11) >> 1) % 10 < 6 ? "f" : source.rows[y >> 1]?.[x >> 1],
      ).join(""),
    ),
  };
  const { image } = renderFakeAi(fine, { ...AI_LIKE, scale: 6, jitter: 0, blur: 0, shift: 0, noise: 0 });
  const box = { x: 0, y: 0, w: image.width, h: image.height };
  const out = restoreOnGrid(image, sceneLabels(image), box, box, S38, S38.colors.max, "whole");
  if (!out.ok) throw Error(out.problem);
  expect(gridAgreement(out.grid, source)).toBeGreaterThan(0.97);
});

test("dense two-by-two texture cannot pass as a clean scene", () => {
  const fine = {
    width: 76,
    height: 104,
    rows: Array.from({ length: 104 }, (_, y) =>
      Array.from({ length: 76 }, (_, x) => ["a", "f", "l", "B"][(y % 2) * 2 + (x % 2)]).join(""),
    ),
  };
  const { image } = renderFakeAi(fine, { ...AI_LIKE, scale: 6, jitter: 0, blur: 0, shift: 0, noise: 0 });
  const box = { x: 0, y: 0, w: image.width, h: image.height };
  expect(restoreOnGrid(image, sceneLabels(image), box, box, S38, S38.colors.max, "whole").ok).toBe(false);
});

test("the backdrop does not ask for a face or a prop", () => {
  expect(gridSentence(S38, "backdrop")).not.toMatch(/face|prop/);
  expect(gridSentence(S38, "sprite")).toContain("face");
});

test.each([
  [64, 88],
  [46, 63],
])("a %ix%i source retains both outer landmarks when target cells have stable colors", (cols, rows) => {
  const { width, height } = S38;

  const grid = {
    width: cols,
    height: rows,
    rows: Array.from({ length: rows }, (_, y) =>
      Array.from({ length: cols }, (_, x) => {
        if (x < 6 || x >= cols - 6) return "a";
        return (x * 7 + y * 11) % 19 === 0 ? "f" : (Math.floor(x / 9) + Math.floor(y / 12)) % 2 ? "b" : "c";
      }).join(""),
    ),
  };
  const { image } = renderFakeAi(grid, { ...AI_LIKE, scale: 7, jitter: 0, blur: 0, shift: 0, noise: 0 });
  const frame = aspectCrop({ x: 0, y: 0, w: image.width, h: image.height }, width, height);
  const out = restoreOnGrid(image, sceneLabels(image), frame, frame, S38, S38.colors.max, "whole");
  if (!out.ok) throw Error(out.problem);
  expect([out.cols, out.rows]).toEqual([width, height]);
  expect(out.grid.rows.every((row) => row.startsWith("aa") && row.endsWith("aa"))).toBe(true);
  expect(out.fidelity).toBeGreaterThan(0.8);
});

test("a legible dense icon keeps the transparent perimeter of its canvas", () => {
  const size = artSizeByKey("s17x18");
  const { image } = renderFakeAi(outlinedSpriteGrid(34, 36), {
    ...AI_LIKE,
    scale: 8,
    jitter: 0,
    blur: 0,
    shift: 0,
    noise: 0,
  });
  const found = spriteLabels(image);
  if (!found.ok) throw Error(found.problem);
  const frame = { x: 0, y: 0, w: image.width, h: image.height };
  const result = restoreOnGrid(image, found.labels, frame, found.box, size, size.colors.max, "whole");
  if (!result.ok) throw Error(result.problem);
  const rows = result.grid.rows;
  expect(rows[0]).toBe(EMPTY_CELL.repeat(size.width));
  expect(rows.at(-1)).toBe(EMPTY_CELL.repeat(size.width));
  expect(rows.every((r) => r.startsWith(EMPTY_CELL) && r.endsWith(EMPTY_CELL))).toBe(true);
});

test("projecting a slightly denser poster keeps thin diagonals using the original ink votes", () => {
  // 用一格宽的斜线穿过目标格边界，部分格的墨色票不足一半。
  const width = 46,
    height = 63;
  const rows = Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) => {
      if (x === 24 + Math.floor((y - 30) / 2) && y > 8 && y < 53) return "a";
      if ((x * 7 + y * 11) % 19 === 0) return "f";
      return (Math.floor(x / 9) + Math.floor(y / 12)) % 2 ? "G" : "w";
    }).join(""),
  );
  const { image } = renderFakeAi(
    { width, height, rows },
    { ...AI_LIKE, scale: 7, jitter: 0, blur: 0, shift: 0, noise: 0 },
  );
  const frame = aspectCrop({ x: 0, y: 0, w: image.width, h: image.height }, S38.width, S38.height);
  const labels = sceneLabels(image);
  const project = (kind: "whole" | "backdrop" | "sprite") => {
    const r = restoreOnGrid(image, labels, frame, frame, S38, S38.colors.max, kind);
    if (!r.ok) throw Error(r.problem);
    expect(r.dense).toBe(true);
    return r;
  };
  const poster = project("whole");
  const background = project("backdrop");
  expect(project("sprite").grid).toEqual(background.grid);
  expect(background.grid).toEqual(background.restored.grid);
  const inkRows = (lines: readonly string[]) => lines.filter((s) => s.includes("a")).length;
  expect(inkRows(poster.grid.rows)).toBeGreaterThan(inkRows(background.grid.rows));
  const stride = poster.restored.hist.length / (S38.width * S38.height);
  for (const [i, c] of [...poster.grid.rows.join("")].entries()) {
    if (c === "a")
      expect(poster.restored.hist[i * stride + PALETTE.findIndex((color) => color.key === "a")]).toBeGreaterThan(0);
  }
});
