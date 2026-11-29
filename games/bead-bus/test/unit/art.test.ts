// Pixelisation, admission and the artwork PNG (ADR-0030).
import { encodePng } from "@erp4/sdk/png";
import { expect, test } from "vitest";
import {
  artworkPng,
  assessImage,
  chooseCandidate,
  gridFromPng,
  validateArtworkContent,
} from "../../src/server/index.ts";
import {
  ART_LIMITS,
  admissionProblems,
  type Grid,
  gridFromRgba,
  gridStats,
  gridToRgba,
  nearestColor,
  PALETTE,
  pixelize,
} from "../../src/shared/index.ts";
import { bandsImage } from "./support/fixtures.ts";
import { randomGrid } from "./support/grids.ts";

/** An RGBA image from rows of [r, g, b, a] pixels. */
function image(rows: readonly (readonly (readonly number[])[])[]) {
  return { width: rows[0]?.length ?? 0, height: rows.length, data: Uint8Array.from(rows.flat(2)) };
}
const RED = [220, 50, 47, 255];
const BLUE = [50, 90, 200, 255];

test("each palette colour is its own nearest colour, and a near colour maps to it", () => {
  for (const [i, color] of PALETTE.entries()) {
    expect(nearestColor(...color.rgb)).toBe(i + 1);
    expect(nearestColor(color.rgb[0] + 3, color.rgb[1] - 3, color.rgb[2])).toBe(i + 1);
  }
  // Black is closest to green (squared distance 37400) in this palette.
  expect(nearestColor(0, 0, 0)).toBe(4);
});

test("a cell takes the most frequent class of its block; transparent and near-white count as empty", () => {
  // One 4×2 block: 5 red, 2 blue, 1 transparent -> red.
  const one = image([
    [RED, RED, RED, BLUE],
    [RED, RED, BLUE, [0, 0, 0, 0]],
  ]);
  expect(pixelize(one, 1, 1)).toEqual(["1"]);
  // 2 red vs 2 white: a tie goes to the lower class, which is empty.
  const tie = image([[RED, RED, [255, 255, 255, 255], [240, 240, 240, 255]]]);
  expect(pixelize(tie, 1, 1)).toEqual(["."]);
  // Alpha 127 is empty, 128 is not.
  expect(pixelize(image([[[220, 50, 47, 127]]]), 1, 1)).toEqual(["."]);
  expect(pixelize(image([[[220, 50, 47, 128]]]), 1, 1)).toEqual(["1"]);
});

test("pixelisation is deterministic and uneven blocks cover every pixel", () => {
  const source = image(
    Array.from({ length: 7 }, (_, y) =>
      Array.from({ length: 5 }, (_, x) => (x < 2 ? RED : y < 3 ? BLUE : [0, 0, 0, 0])),
    ),
  );
  const grid = pixelize(source, 3, 2);
  expect(grid).toEqual(pixelize(source, 3, 2));
  expect(grid).toHaveLength(2);
  expect(() => pixelize(source, 6, 2)).toThrow(RangeError);
});

test("admission has a boundary at every limit and reports all problems at once", () => {
  const filled = (side: number) =>
    Array.from({ length: side }, (_, y) => (y % 2 === 0 ? "1".repeat(side) : "2".repeat(side)));
  const codes = (grid: Grid) => admissionProblems(grid).map((p) => p.code);
  expect(codes(filled(ART_LIMITS.minSide))).toEqual([]);
  expect(codes(filled(ART_LIMITS.maxSide))).toEqual([]);
  expect(codes(filled(ART_LIMITS.minSide - 1))).toEqual(["SIZE"]);
  expect(codes(filled(ART_LIMITS.maxSide + 1))).toEqual(["SIZE"]);
  // Colours: 1 is too few, 2 and 6 are fine, 7 is too many.
  const colors = (n: number) => Array.from({ length: 6 }, (_, y) => String((y % n) + 1).repeat(6));
  expect(codes(colors(1))).toEqual(["COLORS_FEW"]);
  expect(codes(colors(2))).toEqual([]);
  expect(codes(colors(6))).toEqual([]);
  expect(codes(["111111", "222222", "333333", "444444", "555555", "666666", "777777"])).toEqual(["COLORS_MANY"]);
  // Fill: 36 cells; 14 beads is 38%, 15 beads is 41%, against the 40% limit.
  const fill = (beads: number) => {
    const cells = [...("1".repeat(Math.ceil(beads / 2)) + "2".repeat(Math.floor(beads / 2)) + ".".repeat(36 - beads))];
    return Array.from({ length: 6 }, (_, y) => cells.slice(y * 6, y * 6 + 6).join(""));
  };
  expect(codes(fill(15))).toEqual([]);
  expect(codes(fill(14))).toEqual(["FILL_LOW"]);
  // A colour with fewer than 3 beads.
  expect(codes(["111111", "111111", "111111", "111111", "111111", "322222"])).toEqual(["COLOR_SPARSE"]);
  expect(codes([".....", ".....", ".....", ".....", ".....", "....."])).toEqual(["SIZE", "COLORS_FEW", "FILL_LOW"]);
});

test("the artwork PNG round-trips the grid exactly, and encoding is byte-stable", () => {
  const grid = randomGrid(8, 4, 5);
  const bytes = artworkPng(grid);
  expect(bytes).toEqual(artworkPng(grid));
  expect(gridFromPng(bytes)).toEqual({ grid });
  expect(gridFromRgba(gridToRgba(grid))).toEqual({ grid });
});

test("a PNG that is not made of palette colours is refused with a reason, never read as empty", () => {
  const off = encodePng({ width: 1, height: 1, data: Uint8Array.of(1, 2, 3, 255) });
  expect(gridFromPng(off)).toEqual({
    problems: ["1 个像素既不是不透明的调色板颜色，也不是全透明，如 (0,0) rgba(1,2,3,255)"],
  });
  const half = encodePng({ width: 1, height: 1, data: Uint8Array.of(220, 50, 47, 100) });
  expect(gridFromPng(half)).toMatchObject({ problems: [expect.stringContaining("rgba(220,50,47,100)")] });
  expect(gridFromPng(Uint8Array.of(1, 2, 3))).toMatchObject({ problems: [expect.stringContaining("PNG_")] });
});

test("validate_content: admission and the attributes must agree with the PNG", () => {
  const grid = randomGrid(8, 4, 4);
  const stats = gridStats(grid);
  const attributes = { title: "x", width: 8, height: 8, colors: stats.colors, beads: stats.beads };
  expect(validateArtworkContent(artworkPng(grid), attributes)).toEqual([]);
  expect(validateArtworkContent(artworkPng(grid), { ...attributes, colors: 9 })).toEqual([
    `属性 colors 为 9，画作实际为 ${stats.colors}`,
  ]);
  expect(validateArtworkContent(artworkPng(randomGrid(4, 1, 3)), { ...attributes, width: 4, height: 4 })[0]).toContain(
    "尺寸",
  );
  expect(validateArtworkContent(Uint8Array.of(0), attributes)[0]).toContain("PNG");
});

test("assessing a generated image: pixelised to the target, admitted or rejected with reasons", () => {
  const good = assessImage("e1", bandsImage(96, 3), 12);
  expect(good.problems).toEqual([]);
  expect(good.grid).toHaveLength(12);
  expect(assessImage("e1", bandsImage(96, 3), 12)).toEqual(good);
  const flat = assessImage("e2", bandsImage(96, 1), 12);
  expect(flat.problems.join()).toContain("只有 1 种颜色");
  expect(assessImage("e3", bandsImage(8, 3), 12).problems).toEqual(["图片 8×8 小于目标 12×12"]);
  expect(assessImage("e4", Uint8Array.of(1, 2), 12)).toMatchObject({
    grid: null,
    problems: [expect.stringContaining("PNG_")],
  });
});

test("the kept candidate: admitted only, more colours first, then more beads, then the earlier", () => {
  const a = assessImage("a", bandsImage(96, 2), 12);
  const b = assessImage("b", bandsImage(96, 4), 12);
  const c = assessImage("c", bandsImage(96, 4), 12);
  const bad = assessImage("bad", bandsImage(96, 1), 12);
  expect(chooseCandidate([a, b, c])).toBe(1);
  expect(chooseCandidate([bad, a])).toBe(1);
  expect(chooseCandidate([bad])).toBeNull();
  expect(chooseCandidate([])).toBeNull();
});
