// 角色＋背景合成（B2-0017 §5）：角色格原样保留；背景里贴着角色浅色边的一圈改成描边色（角色最常见的深色剪影色，没有
// 用黑）；背景只在看得见的格里合并到「颜色上限 − 角色色数」，预算不足本画幅下限不合成；与角色色太近的背景色改成角色色；
// 共享角色色免费复用，仅新增背景色占预算。尺寸不同不合成。Job：读两件输入，落成来源为「合成」的画作（属性过产品校验、原件过 validate_content、取景不复制）。
import { reportProblems } from "@erp4/sdk";
import { attributeIssuesOf, type TestInputItem } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { artwork } from "../../../module.ts";
import { artworkPng, readArtworkPng } from "../../../src/server/art/artwork-file.ts";
import { artCompose, COMPOSE, composeLayers } from "../../../src/server/art/chains/compose/index.ts";
import { paletteDistance } from "../../../src/server/art/color.ts";
import type { Grid } from "../../../src/server/art/image.ts";
import { generateBackdrop } from "../../../src/server/art/procedural/backdrop.ts";
import { lightness } from "../../../src/server/art/regions.ts";
import { ART_SIZES, artSizeByKey, layerPalette } from "../../../src/server/art/sizes.ts";
import { OUTLINE_LIGHTNESS } from "../../../src/server/art/sprite.ts";
import { EMPTY_CELL, PALETTE } from "../../../src/shared/core/palette.ts";
import { PICTURE_MIN_DELTA_E } from "../../../src/shared/limits.ts";
import { runLeaf } from "../support/jobs.ts";
import { calmBackdropGrid, outlinedSpriteGrid } from "./pixel-openai/render.ts";

const BACKDROP_COLORS_MIN = layerPalette(artSizeByKey("s38x52")).backgroundMin;
const [W, H] = [38, 52];
const fill = (key: string): Grid => ({ width: W, height: H, rows: Array.from({ length: H }, () => key.repeat(W)) });
const layer = () => outlinedSpriteGrid(W, H);
/** 一块浅色方块（没有描边）放在透明层中间。 */
const lightBlock = (key = "r"): Grid => ({
  width: W,
  height: H,
  rows: Array.from({ length: H }, (_, y) =>
    Array.from({ length: W }, (_, x) => (x >= 15 && x < 23 && y >= 20 && y < 30 ? key : EMPTY_CELL)).join(""),
  ),
});
const at = (g: Grid, x: number, y: number) => (g.rows[y] as string)[x] as string;
const colorsOf = (g: Grid) => new Set(g.rows.join("").replaceAll(EMPTY_CELL, ""));
const ok = (r: ReturnType<typeof composeLayers>) => {
  if (!r.ok) throw new Error(r.problem);
  return r;
};

describe("composeLayers", () => {
  test("sprite cells are kept, the rest is backdrop, nothing is empty and colors stay within the limit", () => {
    const sprite = layer();
    const r = ok(composeLayers(sprite, calmBackdropGrid(W, H), 19));
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) if (at(sprite, x, y) !== EMPTY_CELL) expect(at(r.grid, x, y)).toBe(at(sprite, x, y));
    expect(r.grid.rows.join("")).not.toContain(EMPTY_CELL);
    expect(colorsOf(r.grid).size).toBeLessThanOrEqual(19);
    // 闭合的深描边已经把角色和背景隔开：不加描边环。
    expect(r.ring).toBe(0);
  });

  test("a light edge gets a ring of the outline color; without a dark silhouette color the outline is black", () => {
    const r = ok(composeLayers(lightBlock(), fill("t"), 19));
    expect(r.outline).toBe("a");
    expect(r.ring).toBeGreaterThan(0);
    // 方块正上方、左边、右下角正下方的格是描边色；斜角格与离远了的格还是背景。
    expect([at(r.grid, 18, 19), at(r.grid, 14, 25), at(r.grid, 22, 30)]).toEqual(["a", "a", "a"]);
    expect([at(r.grid, 14, 19), at(r.grid, 12, 19)]).toEqual(["t", "t"]);
    expect(lightness(r.outline)).toBeLessThan(OUTLINE_LIGHTNESS);
  });

  test("the outline color is the sprite's most common dark silhouette color", () => {
    // 方块的左边一列是炭黑（深色剪影），其余浅色。
    const g = lightBlock();
    const sprite = {
      ...g,
      rows: g.rows.map((row) => `${row.slice(0, 15)}${row[15] === "r" ? "b" : row[15]}${row.slice(16)}`),
    };
    expect(lightness("b")).toBeLessThan(OUTLINE_LIGHTNESS);
    expect(ok(composeLayers(sprite, fill("t"), 19)).outline).toBe("b");
  });

  test("the backdrop is merged down to what the sprite leaves; too little left is refused", () => {
    const backdrop = calmBackdropGrid(W, H);
    const r = ok(composeLayers(layer(), backdrop, 8));
    expect(r.budget).toBe(8 - r.spriteColors.length);
    expect(colorsOf(r.grid).size).toBeLessThanOrEqual(8);
    const tight = composeLayers(layer(), backdrop, r.spriteColors.length + BACKDROP_COLORS_MIN - 1);
    expect(tight).toMatchObject({ ok: false, problem: expect.stringContaining("背景留") });
  });

  test("shared sprite colors do not consume the backdrop's additional color budget", () => {
    const sprite = layer();
    const shared = [...colorsOf(sprite)];
    const distinct = [...shared];
    for (const color of PALETTE) {
      if (
        distinct.every(
          (key) =>
            paletteDistance(
              PALETTE.findIndex((c) => c.key === key),
              PALETTE.indexOf(color),
            ) >= PICTURE_MIN_DELTA_E,
        )
      )
        distinct.push(color.key);
      if (distinct.length === shared.length + BACKDROP_COLORS_MIN) break;
    }
    expect(distinct).toHaveLength(shared.length + BACKDROP_COLORS_MIN);
    const backdrop: Grid = {
      width: W,
      height: H,
      rows: Array.from({ length: H }, (_, y) =>
        Array.from({ length: W }, (_, x) => distinct[(x + y) % distinct.length]).join(""),
      ),
    };
    const result = ok(composeLayers(sprite, backdrop, distinct.length));
    expect(colorsOf(result.grid)).toEqual(new Set(distinct));
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++)
        if (at(sprite, x, y) === EMPTY_CELL) expect(at(result.grid, x, y)).toBe(at(backdrop, x, y));
  });

  test("a gap in the visible backdrop is refused", () => {
    const backdrop = fill("t");
    const broken = { ...backdrop, rows: [EMPTY_CELL + backdrop.rows[0]?.slice(1), ...backdrop.rows.slice(1)] };
    expect(composeLayers(layer(), broken, 19)).toMatchObject({
      ok: false,
      problem: expect.stringContaining("背景有空格"),
    });
  });

  test("a backdrop color too close to a sprite color becomes that sprite color", () => {
    const keys = PALETTE.map((c) => c.key);
    const pair = keys
      .flatMap((a, i) => keys.map((b, j) => ({ a, b, d: paletteDistance(i, j) })))
      .find((p) => p.a !== p.b && p.d < PICTURE_MIN_DELTA_E && lightness(p.a) >= OUTLINE_LIGHTNESS);
    if (pair === undefined) throw new Error("the palette has no near pair");
    const r = ok(composeLayers(lightBlock(pair.a), fill(pair.b), 19));
    expect(r.remapped).toEqual({ [pair.b]: pair.a });
    expect(r.grid.rows.join("")).not.toContain(pair.b);
  });

  test("layers of different sizes or an empty sprite are refused", () => {
    expect(composeLayers(layer(), calmBackdropGrid(30, 32), 19)).toMatchObject({ ok: false });
    expect(composeLayers(fill(EMPTY_CELL), fill("t"), 19)).toMatchObject({ ok: false });
  });
});

const item = (id: string, product: string, grid: Grid, attributes: Record<string, string | number>): TestInputItem => ({
  item_id: id,
  product,
  attributes,
  content: artworkPng(grid),
  media_type: "image/png",
});
const inputs = (backdropSize = "s38x52") => ({
  sprite: [item("sp-1", "sprite", layer(), { title: "a test cat", size: "s38x52", framing: "half" })],
  backdrop: [item("bd-1", "backdrop", calmBackdropGrid(W, H), { title: "a test room", size: backdropSize })],
});

describe("art_compose", () => {
  test("reads a sprite and a backdrop and lands one composed artwork named after the sprite", async () => {
    const output = await runLeaf(artCompose, { seed: 1 }, { inputs: inputs() });
    const landed = output.items[0];
    expect(landed?.attributes).toMatchObject({
      source_kind: "composed",
      chain: COMPOSE.key,
      chain_version: COMPOSE.version,
      title: "a test cat",
    });
    // 取景不复制：经来源 `sprite.framing` 查（B2-0017 §3）。
    expect(landed?.attributes.framing).toBeUndefined();
    expect(attributeIssuesOf(artwork, landed?.attributes ?? {})).toEqual([]);
    expect(artwork.validate_content?.(landed?.content.bytes ?? new Uint8Array(), landed?.attributes ?? {})).toEqual([]);
    expect(reportProblems(landed?.report?.bytes ?? new Uint8Array())).toEqual([]);
    const read = readArtworkPng(landed?.content.bytes ?? new Uint8Array());
    if ("problems" in read) throw new Error(read.problems.join("；"));
    expect(read.grid.rows.join("")).not.toContain(EMPTY_CELL);
  });

  test("same inputs, same artwork", async () => {
    const [a, b] = [
      await runLeaf(artCompose, { seed: 1 }, { inputs: inputs() }),
      await runLeaf(artCompose, { seed: 1 }, { inputs: inputs() }),
    ];
    expect(Buffer.from(a.items[0]?.content.bytes ?? [])).toEqual(Buffer.from(b.items[0]?.content.bytes ?? []));
  });

  test("a backdrop of another size is PIXEL_BUS_ARTWORK_NOT_ADMITTED", async () => {
    await expect(runLeaf(artCompose, { seed: 1 }, { inputs: inputs("s30x32") })).rejects.toMatchObject({
      code: "PIXEL_BUS_ARTWORK_NOT_ADMITTED",
      detail: expect.stringContaining("背景的尺寸"),
    });
  });
});

test.each(ART_SIZES)("composes real theme layers as a filled scene at $key", async (size) => {
  const { width, height, key } = size;
  const palette = layerPalette(size);
  const layer = outlinedSpriteGrid(width, height);
  const sprite = { ...layer, rows: layer.rows.map((row) => row.replaceAll("f", "a")) };
  const backdrop = generateBackdrop(width, height, 9n, "clouds", palette.backgroundDefault);
  const attrs = { title: "分层", size: key };
  const params = { size: key, seed: 9 };
  const output = await runLeaf(artCompose, params, {
    inputs: { sprite: [item("sp", "sprite", sprite, attrs)], backdrop: [item("bg", "backdrop", backdrop, attrs)] },
  });
  const landed = output.items[0];
  if (!landed) throw Error("missing composition");
  expect(landed.attributes).toMatchObject({ transparent: false, size: key });
  expect(artwork.validate_content?.(landed.content.bytes, landed.attributes)).toEqual([]);
  expect(composeLayers(sprite, backdrop, size.colors.max + 1)).toMatchObject({ ok: false });
  expect(
    artCompose.params.safeParse({ ...params, sprite: "sp", backdrop: "bg", colors: size.colors.max + 1 }).success,
  ).toBe(false);
});
