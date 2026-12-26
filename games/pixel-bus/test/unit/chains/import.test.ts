// 原生网格只验收，不再规整。
import { encodePng } from "@erp4/sdk/png";
import { attributeIssuesOf } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { artwork } from "../../../module.ts";
import { artworkPng, readArtworkPng } from "../../../src/server/art/artwork-file.ts";
import { artImport, IMPORT } from "../../../src/server/art/chains/import/index.ts";
import { artSizeByKey } from "../../../src/server/art/sizes.ts";
import { runLeaf } from "../support/jobs.ts";
import { PRESET_SIZES, presetGrid } from "../support/presets.ts";

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
const size = artSizeByKey("s38x52");
const run = (image: Uint8Array, params: Record<string, unknown> = {}) =>
  runLeaf(artImport, { image: b64(image), title: "测试画", source: "单元测试合成图", seed: 1, ...params });
const gridOf = (bytes: Uint8Array | undefined) => {
  const read = readArtworkPng(bytes ?? new Uint8Array());
  if ("problems" in read) throw new Error(read.problems.join("；"));
  return read.grid;
};
describe("art_import", () => {
  test("a one-cell-per-pixel picture at the preset size lands as an imported artwork, cell for cell", async () => {
    const grid = presetGrid("s38x52");
    const output = await run(artworkPng(grid));
    const item = output.items[0];
    expect(item?.attributes).toMatchObject({
      source_kind: "imported",
      chain: IMPORT.key,
      title: "测试画",
    });
    expect(gridOf(item?.content.bytes).rows).toEqual(grid.rows);
    expect(attributeIssuesOf(artwork, item?.attributes ?? {})).toEqual([]);
    expect(artwork.validate_content?.(item?.content.bytes ?? new Uint8Array(), item?.attributes ?? {})).toEqual([]);
    expect(new TextDecoder().decode(item?.report?.bytes)).toContain("单元测试合成图");
  });

  test("every preset size is importable; the small preset keeps its empty cells", async () => {
    for (const key of PRESET_SIZES) {
      const grid = presetGrid(key);
      const item = (await run(artworkPng(grid), { size: key })).items[0];
      expect(item?.attributes).toMatchObject({ source_kind: "imported", size: key });
      expect(gridOf(item?.content.bytes).rows).toEqual(grid.rows);
    }
  });

  test("an unreadable picture or one that fails admission is not admitted", async () => {
    await expect(run(new Uint8Array([1, 2, 3]))).rejects.toMatchObject({ code: "PIXEL_BUS_ARTWORK_NOT_ADMITTED" });
    // 整张透明：没有珠子。
    const blank = Array.from({ length: size.height }, () => ".".repeat(size.width));
    await expect(run(artworkPng({ width: size.width, height: size.height, rows: blank }))).rejects.toMatchObject({
      code: "PIXEL_BUS_ARTWORK_NOT_ADMITTED",
    });
    // 铺满不允许空格：上半张透明。
    const half = presetGrid("s38x52").rows.map((row, y) => (y < size.height / 2 ? ".".repeat(size.width) : row));
    await expect(run(artworkPng({ width: size.width, height: size.height, rows: half }))).rejects.toMatchObject({
      code: "PIXEL_BUS_ARTWORK_NOT_ADMITTED",
    });
  });

  test("same picture, same artwork", async () => {
    const bytes = artworkPng(presetGrid("s38x52"));
    const [a, b] = [await run(bytes), await run(bytes)];
    expect(Buffer.from(a.items[0]?.content.bytes ?? [])).toEqual(Buffer.from(b.items[0]?.content.bytes ?? []));
  });
});

test("composition is explicit per imported artwork and cannot erase a required scene", async () => {
  const grid = presetGrid("s24x28");
  const png = artworkPng({ ...grid, rows: grid.rows.map((row, i) => (i === 0 ? "." + row.slice(1) : row)) });
  const item = (await run(png, { size: "s24x28", composition: "SUBJECT" })).items[0];
  expect(item?.attributes).toMatchObject({ size: "s24x28", transparent: true });
  expect(gridOf(item?.content.bytes).rows[0]?.startsWith(".")).toBe(true);
  await expect(run(png, { size: "s24x28", composition: "SCENE" })).rejects.toMatchObject({
    code: "PIXEL_BUS_ARTWORK_NOT_ADMITTED",
  });
  await expect(run(artworkPng(presetGrid("s17x18")), { size: "s17x18", composition: "SCENE" })).rejects.toMatchObject({
    code: "PIXEL_BUS_ARTWORK_NOT_ADMITTED",
  });
});

test("native import refuses resizing, approximate colors and palette changes", async () => {
  await expect(run(artworkPng(presetGrid("s17x18")))).rejects.toMatchObject({
    code: "PIXEL_BUS_ARTWORK_NOT_ADMITTED",
  });
  const data = new Uint8Array(38 * 52 * 4).fill(255);
  data.set([1, 2, 3, 128]);
  await expect(run(encodePng({ width: 38, height: 52, data }))).rejects.toMatchObject({
    code: "PIXEL_BUS_ARTWORK_NOT_ADMITTED",
  });
  expect(artImport.params.safeParse({ title: "测试", source: "测试", image: "AAAA", colors: 16 }).success).toBe(false);
});
