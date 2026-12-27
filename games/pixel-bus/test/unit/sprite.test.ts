// 旧角色件（B2-0017）：描边占比的口径（画边不算剪影），以及 `validate_content` 核对尺寸、珠子与读数。
import { expect, test } from "vitest";
import { artworkPng } from "../../src/server/art/artwork-file.ts";
import { coverageOf, outlineShare, spriteReadings, validateSpriteContent } from "../../src/server/art/sprite.ts";
import { outlinedSpriteGrid } from "./support/layer-grids.ts";

const layer = () => outlinedSpriteGrid(38, 52);
const attrs = () => {
  const grid = layer();
  const colors = new Set(grid.rows.join("").replaceAll(".", "")).size;
  return { size: "s38x52", colors, coverage: coverageOf(grid), ...spriteReadings(grid) };
};

test("a closed dark outline reads as full; recoloring lowers it; the picture edge is not a silhouette", () => {
  const g = layer();
  expect(outlineShare(g)).toBe(1);
  expect(outlineShare({ ...g, rows: g.rows.map((r) => r.replaceAll("a", "j")) })).toBeLessThan(1);
  expect(outlineShare({ ...g, height: 30, rows: g.rows.slice(0, 30) })).toBe(1);
  expect(coverageOf({ width: 2, height: 2, rows: ["a.", ".."] })).toBe(0.25);
});

test("stored sprites must match their preset size, hold beads and agree with their readings", () => {
  expect(validateSpriteContent(artworkPng(layer()), attrs())).toEqual([]);
  expect(validateSpriteContent(artworkPng(outlinedSpriteGrid(28, 44)), attrs())[0]).toMatch(/预设/);
  const empty = { width: 38, height: 52, rows: Array.from({ length: 52 }, () => ".".repeat(38)) };
  expect(validateSpriteContent(artworkPng(empty), attrs())[0]).toMatch(/没有一颗珠子/);
  expect(validateSpriteContent(artworkPng(layer()), { ...attrs(), outline: 0.5 })[0]).toMatch(/outline/);
});
