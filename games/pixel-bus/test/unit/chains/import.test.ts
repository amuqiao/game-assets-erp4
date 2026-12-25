// 外部画作导入（B2-0005 §1、R23）：一格一像素的原图逐像素映射、放大过的像素画按格还原，都走同一套规整与准入，落成
// 来源为「外部导入」的画作；颜色多于上限或有同图近色时合并；读不了的原图与不准入的画作按 PIXEL_BUS_ARTWORK_NOT_ADMITTED 失败。
import { encodePng } from "@erp4/sdk/png";
import { attributeIssuesOf } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { artwork } from "../../../module.ts";
import { artworkPng, readArtworkPng } from "../../../src/server/art/artwork-file.ts";
import { artImport, IMPORT } from "../../../src/server/art/chains/import/index.ts";
import { closestPair } from "../../../src/server/art/merge.ts";
import { artSizeByKey } from "../../../src/server/art/sizes.ts";
import { PALETTE } from "../../../src/shared/core/palette.ts";
import { PICTURE_MIN_DELTA_E } from "../../../src/shared/limits.ts";
import { runLeaf } from "../support/jobs.ts";
import { PRESET_SIZES, presetGrid } from "../support/presets.ts";
import { pixelArtGrid, renderFakeAi } from "./pixel-openai/render.ts";

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
const size = artSizeByKey("s38x52");
const run = (image: Uint8Array, params: Record<string, unknown> = {}) =>
  runLeaf(artImport, { image: b64(image), title: "测试画", source: "单元测试合成图", seed: 1, ...params });
const gridOf = (bytes: Uint8Array | undefined) => {
  const read = readArtworkPng(bytes ?? new Uint8Array());
  if ("problems" in read) throw new Error(read.problems.join("；"));
  return read.grid;
};
const colorsIn = (rows: readonly string[]) => new Set(rows.join("").replaceAll(".", "")).size;

describe("art_import", () => {
  test("the parameter contract rejects colors outside the selected size before production", () => {
    const params = { size: "s17x18", image: "AAAA", title: "测试", source: "测试", colors: 19 };
    const result = artImport.params.safeParse(params);
    expect(result.success).toBe(false);
    if (result.success) throw Error("Expected color rejection");
    expect(result.error.issues[0]?.path).toEqual(["colors"]);
    expect(artImport.params.safeParse({ ...params, colors: 6 }).success).toBe(true);
    expect(artImport.params.safeParse({ ...params, colors: undefined }).success).toBe(true);
  });

  test("a one-cell-per-pixel picture at the preset size lands as an imported artwork, cell for cell", async () => {
    const grid = presetGrid("s38x52");
    const output = await run(artworkPng(grid));
    const item = output.items[0];
    expect(item?.attributes).toMatchObject({
      source_kind: "imported",
      chain: IMPORT.key,
      title: "测试画",
      fidelity: 1,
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
      // 颜色可能被合并（近色、超上限），空格的位置不变。
      const empties = (rows: readonly string[]) => rows.map((row) => row.replace(/[^.]/g, "#"));
      expect(empties(gridOf(item?.content.bytes).rows)).toEqual(empties(grid.rows));
    }
  });

  test("more colours than the cap and near pairs are merged by the artwork stage, not left to level making", async () => {
    // 每列一个调色板色：38 色，含同图色差 < 7 的近色对。
    const rows = Array.from({ length: size.height }, () =>
      Array.from({ length: size.width }, (_, x) => (PALETTE[x] as (typeof PALETTE)[number]).key).join(""),
    );
    const output = await run(artworkPng({ width: size.width, height: size.height, rows }), { colors: 12 });
    const out = gridOf(output.items[0]?.content.bytes);
    expect(colorsIn(out.rows)).toBeLessThanOrEqual(12);
    expect(closestPair(out)?.deltaE).toBeGreaterThanOrEqual(PICTURE_MIN_DELTA_E);
  });

  test("an upscaled pixel-art picture is restored on its grid", async () => {
    // 放大 6 倍、带格宽抖动与轻微模糊（不加噪声，免得 PNG 超过导入上限）。
    const image = renderFakeAi(pixelArtGrid(38, 52, 21n), {
      scale: 6,
      jitter: 0.15,
      blur: 1,
      shift: 4,
      noise: 0,
      seed: 5n,
    });
    const output = await run(encodePng(image.image));
    const item = output.items[0];
    expect(item?.attributes.fidelity).toBeGreaterThan(0.8);
    expect(gridOf(item?.content.bytes)).toMatchObject({ width: 38, height: 52 });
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

  test("an illustration is pixelized to the preset grid; one with transparent pixels is not admitted", async () => {
    // 模糊放大的场景当「插画」：按格还原之外的另一条路，同样落成画作、过准入。
    const image = renderFakeAi(pixelArtGrid(38, 52, 3n), {
      scale: 6,
      jitter: 0.15,
      blur: 2,
      shift: 4,
      noise: 2,
      seed: 1n,
    }).image;
    const out = await run(encodePng(image), { kind: "illustration" });
    const grid = gridOf(out.items[0]?.content.bytes);
    expect([grid.width, grid.height]).toEqual([size.width, size.height]);
    expect(colorsIn(grid.rows)).toBeLessThanOrEqual(size.colors.max);
    expect(attributeIssuesOf(artwork, out.items[0]?.attributes ?? {})).toEqual([]);
    const clear = { ...image, data: Uint8Array.from(image.data, (v, i) => (i === 3 ? 0 : v)) };
    await expect(run(encodePng(clear), { kind: "illustration" })).rejects.toMatchObject({
      code: "PIXEL_BUS_ARTWORK_NOT_ADMITTED",
      detail: expect.stringContaining("透明像素"),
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

test("an exact pixel enlargement preserves transparent margins and isolated dots", async () => {
  const grid = {
    width: 17,
    height: 18,
    rows: Array.from({ length: 18 }, (_, y) =>
      y === 1 ? "........a........" : y >= 5 && y <= 13 ? "....aaaafffff...." : ".................",
    ),
  };
  const direct = await run(artworkPng(grid), { size: "s17x18" });
  const expanded = {
    width: 51,
    height: 54,
    rows: grid.rows.flatMap((row) => Array<string>(3).fill([...row].map((c) => c.repeat(3)).join(""))),
  };
  const enlarged = await run(artworkPng(expanded), { size: "s17x18" });
  expect(gridOf(enlarged.items[0]?.content.bytes)).toEqual(gridOf(direct.items[0]?.content.bytes));
});

test("native import refuses resizing, approximate colors and palette changes", async () => {
  const native = { kind: "native" };
  await expect(run(artworkPng(presetGrid("s17x18")), native)).rejects.toMatchObject({
    code: "PIXEL_BUS_ARTWORK_NOT_ADMITTED",
  });
  const data = new Uint8Array(38 * 52 * 4).fill(255);
  data.set([1, 2, 3, 128]);
  await expect(run(encodePng({ width: 38, height: 52, data }), native)).rejects.toMatchObject({
    code: "PIXEL_BUS_ARTWORK_NOT_ADMITTED",
  });
  expect(
    artImport.params.safeParse({ ...native, title: "测试", source: "测试", image: "AAAA", colors: 16 }).success,
  ).toBe(false);
});
