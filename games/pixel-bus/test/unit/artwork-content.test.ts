// 画作原件与读数（B2-0005 §6）：规范 PNG 往返、尺寸与透明规则、属性与特征一致；纹理读数。

import { encodePng } from "@erp4/sdk/png";
import { describe, expect, test } from "vitest";
import {
  artSizeByKey,
  artworkAttributes,
  artworkPng,
  evaluate,
  readArtworkPng,
  textureOf,
  validateArtworkContent,
} from "../../src/server/index.ts";
import { presetGrid } from "./support/presets.ts";

/** 画面规格的属性（B2-0006 §8.5）。 */
const PICTURE_NAMES = [
  "picture_model",
  "picture_model_version",
  "picture_hit",
  "picture_loss",
  "choice",
  "choice_1",
  "choice_2",
  "choice_3",
  "choice_4",
  "choice_5",
  "big_share",
  "narrow",
  "occluded_share",
  "top_region",
  "row_colors",
  "noise",
  "locked",
  "leak",
  // 结构读数（B2-0016 §3）：只记录，同样由原件测得。
  "region_cv",
  "max_gate_share",
  "lock_depth",
  "color_entropy",
  "outline_coverage",
  "colorfulness",
  // 与竞品参考分布的距离（B2-0006 §9.1）。
  "pattern_kl",
  "area_w1",
  // 画风与纹理（p3 版本 6、7 进损失）。
  "flat_noise",
  "eff_colors",
  "mirror",
  "edge_de",
  "hard_edges",
] as const;
/** 画面读数（原件测得，`validate_content` 核对）。 */
const READING_NAMES = PICTURE_NAMES.slice(4);
const FEATURE_NAMES = [
  "layers",
  "occluded_colors",
  "occluded_cars",
  "max_occlusion",
  "dependency_cycles",
  "ceiling_dock",
] as const;
/** 网格自己的特征属性（按预设默认 Smax，S4）：让断言只盯着要测的那几项。 */
const featuresOf = (grid: { width: number; height: number; rows: string[] }, size: string) => {
  const all = artworkAttributes(
    { title: "x", size: artSizeByKey(size), source_kind: "generated", usage: "production" },
    grid,
    1,
  );
  return Object.fromEntries(
    [...FEATURE_NAMES, "edge_density", "mean_region", ...READING_NAMES].map((name) => [name, all[name]]),
  );
};

describe("artwork content", () => {
  test("palette PNG round trip: transparent cells are empty", () => {
    const grid = { width: 4, height: 3, rows: ["aaaa", "jjjj", "u..u"] };
    expect(readArtworkPng(artworkPng(grid))).toEqual({ grid });
  });

  test("semi-transparent and non-palette pixels are refused, with a few located examples", () => {
    const data = new Uint8Array(2 * 1 * 4);
    data.set([224, 51, 46, 128], 0);
    data.set([1, 2, 3, 255], 4);
    expect(validateArtworkContent(encodePng({ width: 2, height: 1, data }), {})).toEqual([
      "2 个像素既不是不透明的调色板颜色，也不是全透明，如 (0,0) rgba(224,51,46,128)、(1,0) rgba(1,2,3,255)",
    ]);
    expect(validateArtworkContent(Uint8Array.of(1), {})).toEqual([expect.stringMatching(/^PNG 无法读取/)]);
  });

  test("the size must be a preset and match the picture; a scene has no empty cell; attributes agree", () => {
    const scene = {
      width: 24,
      height: 28,
      rows: Array.from({ length: 28 }, (_, y) => "uqab".charAt(Math.floor(y / 7)).repeat(24)),
    };
    const attrs = {
      source_kind: "generated",
      title: "x",
      size: "s24x28",
      transparent: false,
      beads: 672,
      colors: 4,
      accent_colors: 0,
      min_color_beads: 168,
      fidelity: 0.97,
      ...featuresOf(scene, "s24x28"),
    };
    expect(validateArtworkContent(artworkPng(scene), attrs)).toEqual([]);
    // The features are measured on the picture (default Smax of the preset, S4) and must agree too.
    const ceiling = Number(featuresOf(scene, "s24x28").ceiling_dock);
    const wrong = ceiling === 1 ? 2 : 1;
    expect(validateArtworkContent(artworkPng(scene), { ...attrs, ceiling_dock: wrong })).toEqual([
      `属性 ceiling_dock 为 ${wrong}，画作实际为 ${ceiling}`,
    ]);
    expect(validateArtworkContent(artworkPng(scene), { ...attrs, size: "s20x20" })).toEqual([
      "属性 size 为 s20x20，不是预设尺寸",
    ]);
    expect(validateArtworkContent(artworkPng(scene), { ...attrs, size: "s17x18" })).toEqual([
      "原件 24×28，预设 s17x18 是 17×18",
    ]);
    const holed = { ...scene, rows: [`.${"u".repeat(23)}`, ...scene.rows.slice(1)] };
    expect(validateArtworkContent(artworkPng(holed), { ...attrs, ...featuresOf(holed, "s24x28") })).toEqual([
      "空格：要求 不允许（铺满），实际 1 格",
      "属性 beads 为 672，画作实际为 671",
      "属性 min_color_beads 为 168，画作实际为 167",
    ]);
    // 透明留空开着时同一尺寸允许空格（R60）；开关必须是布尔。
    expect(
      validateArtworkContent(artworkPng(holed), { ...attrs, ...featuresOf(holed, "s24x28"), transparent: true }),
    ).toEqual(["属性 beads 为 672，画作实际为 671", "属性 min_color_beads 为 168，画作实际为 167"]);
    const { transparent: _, ...untold } = attrs;
    expect(validateArtworkContent(artworkPng(scene), untold)).toEqual(["属性 transparent 为 undefined，应为布尔"]);
    // A color with fewer beads than Smax 24 is an accent; the counts must agree with the picture.
    const accent = { ...scene, rows: [`j${"u".repeat(23)}`, ...scene.rows.slice(1)] };
    expect(
      validateArtworkContent(artworkPng(accent), {
        ...attrs,
        colors: 5,
        min_color_beads: 1,
        ...featuresOf(accent, "s24x28"),
      }),
    ).toEqual(["属性 accent_colors 为 0，画作实际为 1"]);
    // A single subject may leave cells empty; there is no re-admission against a target (R28).
    const subject = {
      width: 17,
      height: 18,
      rows: Array.from({ length: 18 }, (_, y) => (y < 9 ? "." : y < 14 ? "j" : "q").repeat(17)),
    };
    expect(
      validateArtworkContent(artworkPng(subject), {
        ...attrs,
        size: "s17x18",
        transparent: true,
        width: 17,
        height: 18,
        beads: 153,
        colors: 2,
        accent_colors: 0,
        min_color_beads: 68,
        ...featuresOf(subject, "s17x18"),
      }),
    ).toEqual([]);
  });
});

describe("one ruler (R68)", () => {
  test("the stored picture loss and hit equal what the evaluator measures for the same artwork", () => {
    for (const key of ["s24x28", "s38x52"] as const) {
      const preset = presetGrid(key);
      const grid = { width: preset.width, height: preset.height, rows: [...preset.rows] };
      const size = artSizeByKey(key);
      const attributes = artworkAttributes(
        { title: "画", size, source_kind: "imported", usage: "production" },
        grid,
        0.9,
      );
      const { picture } = evaluate(grid, size, 0.9);
      expect([attributes.picture_loss, attributes.picture_hit]).toEqual([picture.loss, picture.hit]);
    }
  });
});

describe("texture (layering readings)", () => {
  test("edge density counts differing neighbour pairs; mean region is beads per same-colour 4-connected region", () => {
    // 全同色：没有边界，一整块。
    expect(textureOf({ width: 3, height: 2, rows: ["aaa", "aaa"] })).toEqual({
      flatNoise: 0,
      edgeDensity: 0,
      meanRegion: 6,
    });
    // 棋盘：每对相邻都异色，每颗珠子自成一块。
    expect(textureOf({ width: 3, height: 2, rows: ["aba", "bab"] })).toEqual({
      flatNoise: 0,
      edgeDensity: 1,
      meanRegion: 1,
    });
    // 两条色带：7 对里 3 对异色（竖向），两块各 3 珠。
    expect(textureOf({ width: 3, height: 2, rows: ["aaa", "bbb"] })).toEqual({
      flatNoise: 0,
      edgeDensity: 0.429,
      meanRegion: 3,
    });
    // 空格不算珠子也不算珠对；对角相接不连通。
    expect(textureOf({ width: 2, height: 2, rows: ["a.", ".a"] })).toEqual({
      flatNoise: 0,
      edgeDensity: 0,
      meanRegion: 1,
    });
  });

  test("flat noise is the share of isolated beads whose four neighbours are one colour", () => {
    // 平坦色块里的一个点：唯一的孤立珠，四邻同色。
    expect(textureOf({ width: 3, height: 3, rows: ["aaa", "aba", "aaa"] }).flatNoise).toBe(1);
    // 交界处的点：四邻两种颜色，孤立但不在平坦区。
    expect(textureOf({ width: 3, height: 3, rows: ["aaa", "aba", "ccc"] }).flatNoise).toBe(0);
    // 贴画边的孤立珠：画外算不同，不算平坦区。
    expect(textureOf({ width: 3, height: 2, rows: ["aba", "aaa"] }).flatNoise).toBe(0);
  });
});

test.each([
  ["aa", "颜色不足"],
  ["ef", "同图色差"],
])("rejects internally consistent but unusable artwork %s", (pair, problem) => {
  const grid = { width: 17, height: 18, rows: Array.from({ length: 18 }, (_, i) => pair.charAt(i % 2).repeat(17)) };
  const attrs = artworkAttributes(
    { title: "测试", size: artSizeByKey("s17x18"), source_kind: "imported", usage: "production" },
    grid,
    1,
  );
  expect(validateArtworkContent(artworkPng(grid), attrs)).toEqual([expect.stringContaining(problem)]);
});
