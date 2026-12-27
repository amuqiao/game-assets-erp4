// 旧背景件（B2-0017）：`validate_content` 核对尺寸、铺满与读数。
import { expect, test } from "vitest";
import { artworkPng } from "../../src/server/art/artwork-file.ts";
import { backdropReadings, validateBackdropContent } from "../../src/server/art/backdrop.ts";
import { calmBackdropGrid } from "./support/layer-grids.ts";

const attrs = () => {
  const grid = calmBackdropGrid();
  return { size: "s38x52", colors: new Set(grid.rows.join("")).size, ...backdropReadings(grid) };
};

test("stored backdrops must match their preset size, be full and agree with their readings", () => {
  const calm = calmBackdropGrid();
  expect(validateBackdropContent(artworkPng(calm), attrs())).toEqual([]);
  expect(validateBackdropContent(artworkPng(calm), { ...attrs(), size: "s30x32" })[0]).toMatch(/预设/);
  const holed = calmBackdropGrid();
  holed.rows[0] = `.${holed.rows[0]?.slice(1)}`;
  expect(validateBackdropContent(artworkPng(holed), attrs())[0]).toMatch(/铺满/);
  expect(validateBackdropContent(artworkPng(calm), { ...attrs(), hard_edges: 0.9 })[0]).toMatch(/hard_edges/);
  expect(validateBackdropContent(new Uint8Array([1, 2, 3]), attrs()).length).toBeGreaterThan(0);
});
