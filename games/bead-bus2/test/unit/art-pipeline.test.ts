// 画作管线（B2-0005 §2–§5）：预设尺寸与颜色区间、两套提示词、两套构图（单主体去背景留空、铺满取中心）、多切法切格、
// 超上限合并、颜色不足拒收、准入逐条、挑选与确定性。夹具：三张设计图（品红底白色雪人、带镂空的甜甜圈、含近背景色的
// 主体）与由试验画作栅格化的 17×18 品红底单主体、24×28 与 38×52 铺满场景（B2-0014 §1）。
import { readFileSync } from "node:fs";
import { encodePng } from "@erp4/sdk/png";
import { describe, expect, test } from "vitest";
import {
  ART_SIZES,
  type Assessment,
  admissionChecks,
  artPrompt,
  artSizeByKey,
  assessImage,
  CUT_SHIFTS,
  chooseCandidate,
  deltaE2000,
  type Grid,
  mergeToN,
  PALETTE_LAB,
  paletteDistance,
  rgbToLab,
} from "../../src/server/index.ts";
import { PALETTE } from "../../src/shared/index.ts";
import {
  donut,
  gradient,
  MAGENTA,
  nearBackground,
  PINK_PURPLE,
  type Rgb,
  sectors,
  snowman,
  tiny,
} from "./support/images.ts";

const grid = (rows: string[]): Grid => ({ width: rows[0]?.length ?? 0, height: rows.length, rows });
const count = (g: Grid, key: string) => [...g.rows.join("")].filter((c) => c === key).length;
const beadsOf = (g: Grid) => g.rows.join("").replaceAll(".", "").length;
const colorSet = (g: Grid) => new Set(g.rows.join("").replaceAll(".", ""));
const fixture = (name: string) =>
  new Uint8Array(readFileSync(new URL(`../fixtures/artworks/${name}`, import.meta.url)));
const S17 = artSizeByKey("s17x18");
const S24 = artSizeByKey("s24x28");
const S38 = artSizeByKey("s38x52");
/** 24×28 with the pre-R43 color range: for pipeline steps exercised on fixtures with few colors. */
const S24_LOOSE = { ...S24, colors: { min: 2, max: 8 } };
const hex = (key: string): Rgb => PALETTE.find((c) => c.key === key)?.rgb as unknown as Rgb;

/** 铺满的竖条纹图：每格 `cell` 像素，列 c 取 `keys[c % keys.length]`；`offset` 像素的整体右移（左边沿用第一列色）。 */
function stripes(size: { width: number; height: number }, keys: string[], cell = 12, offset = 0): Uint8Array {
  const [w, h] = [size.width * cell, size.height * cell];
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = Math.max(0, Math.floor((x - offset) / cell));
      const [r, g, b] = hex(keys[c % keys.length] as string);
      data.set([r, g, b, 255], (y * w + x) * 4);
    }
  return encodePng({ width: w, height: h, data });
}

describe("color distance", () => {
  test("CIEDE2000 matches the Sharma–Wu–Dalal (2005) test pairs", () => {
    const pairs: [[number, number, number], [number, number, number], number][] = [
      [[50, 2.6772, -79.7751], [50, 0, -82.7485], 2.0425],
      [[50, 0, 0], [50, -1, 2], 2.3669],
      [[50, 2.49, -0.001], [50, -2.49, 0.0009], 7.1792],
      [[50, 2.5, 0], [73, 25, -18], 27.1492],
      [[60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387], 1.2644],
      [[2.0776, 0.0795, -1.135], [0.9033, -0.0636, -0.5514], 0.9082],
    ];
    for (const [a, b, want] of pairs) {
      expect(deltaE2000(a, b)).toBeCloseTo(want, 4);
      expect(deltaE2000(b, a)).toBeCloseTo(want, 4);
    }
    const white = rgbToLab(255, 255, 255);
    expect(white[0]).toBeCloseTo(100, 3);
    expect(Math.abs(white[1]) + Math.abs(white[2])).toBeLessThan(0.01);
  });

  test("the 25-color palette keeps every pair at least 12 apart", () => {
    expect(PALETTE).toHaveLength(25);
    expect(new Set(PALETTE.map((c) => c.key)).size).toBe(25);
    for (let i = 0; i < PALETTE.length; i++)
      for (let j = i + 1; j < PALETTE.length; j++) expect(paletteDistance(i, j)).toBeGreaterThanOrEqual(12);
  });
});

describe("preset sizes and prompts (B2-0005 §2–§3, R24, R25)", () => {
  test("five presets: colors 2–4, 12–16, 12–16, 14–18, 16–20 (R43); only 17×18 leaves space", () => {
    expect(
      ART_SIZES.map((s) => [s.key, s.width, s.height, s.composition, s.canvas, s.colors.min, s.colors.max, s.smax]),
    ).toEqual([
      ["s17x18", 17, 18, "SUBJECT", "1024x1024", 2, 4, 15],
      ["s24x28", 24, 28, "SCENE", "1024x1024", 12, 16, 24],
      ["s30x32", 30, 32, "SCENE", "1024x1024", 12, 16, 32],
      ["s38x42", 38, 42, "SCENE", "1024x1024", 14, 18, 40],
      ["s38x52", 38, 52, "SCENE", "1024x1536", 16, 20, 45],
    ]);
    expect(() => artSizeByKey("s20x20")).toThrow("unknown artwork size s20x20");
  });

  test("17×18 uses the single-subject template on flat magenta, asking for the upper limit of colors", () => {
    const prompt = artPrompt("a red apple", "cute, rounded", S17);
    expect(prompt).toBe(
      [
        "a red apple, cute, rounded. Pixel-art style flat icon of a single simple subject for a 17x18 bead grid,",
        "drawn in large blocks (about 9x9 blocks across the whole canvas), centered,",
        "the subject filling about 70% of the canvas with an empty margin on all sides,",
        "on a plain solid magenta (#FF00FF) background: one flat color, no gradient, no shadow, no ground, no frame.",
        "Use exactly 4 distinct flat colors in bold, clearly separated color blocks, no gradients or soft shading,",
        "a dark outline one block thick, no text, no tiny details, no faces or eyes, no dense dots, no holes.",
      ].join("\n"),
    );
    expect(artPrompt("a fish", undefined, S17)).toMatch(/^a fish\. Pixel-art style flat icon/);
  });

  test("24×28 and up use the full-scene template: grid, half-resolution blocks and P = the upper limit", () => {
    const prompt = artPrompt("a lighthouse by the sea", undefined, S38);
    expect(prompt).toBe(
      [
        "a lighthouse by the sea. Pixel-art style flat scene for a 38x52 bead grid, filling the entire canvas edge to edge,",
        "drawn in large blocks (about 19x26 blocks across the whole canvas): a few big objects overlapping",
        "a layered background (far, middle and near bands such as sky, hills, ground or water), no empty space, no border.",
        "Use exactly 20 distinct flat colors in total including the background, every one clearly different from the others:",
        "give the sky, the ground and each main object two or three distinct tones each (light, mid and dark flat areas),",
        "so the whole palette is used; bold, clearly separated color blocks, every color covering a visible area,",
        "no gradients or soft shading, dark outlines one block thick, no text, no tiny details, no faces or eyes, no dense dots.",
      ].join("\n"),
    );
    expect(artPrompt("a street", undefined, artSizeByKey("s30x32"))).toContain("Use exactly 16 distinct flat colors");
    expect(artPrompt("a street", undefined, S24)).toContain("(about 12x14 blocks across the whole canvas)");
    expect(artPrompt("a street", undefined, artSizeByKey("s38x42"))).not.toContain("magenta");
  });
});

describe("single subject (17×18): background removed, subject framed to 17:18", () => {
  test("① a white subject on magenta is kept: the background comes from the edges, not from brightness", () => {
    const a = assessImage(snowman(), S17);
    expect(a.background).toEqual({ kind: "COLOR", hex: "#ff00ff", purity: 1 });
    expect(a.problems).toEqual([]);
    const g = a.chosen?.grid as Grid;
    expect([g.width, g.height]).toEqual([17, 18]);
    // White is the snowman's body: the most beads of any color.
    expect(count(g, "d")).toBeGreaterThan(beadsOf(g) / 2);
    expect(colorSet(g)).toEqual(new Set(["a", "d", "j", "n"]));
    expect(a.chosen?.merges).toEqual([]);
  });

  test("② the donut's hole is background although it does not touch the edge (no connectivity required)", () => {
    const a = assessImage(donut(), S17);
    expect(a.problems).toEqual([]);
    const g = a.chosen?.grid as Grid;
    const [cx, cy] = [Math.floor(g.width / 2), Math.floor(g.height / 2)];
    for (const [x, y] of [
      [cx, cy],
      [cx - 1, cy],
      [cx, cy - 1],
    ] as const)
      expect(g.rows[y]?.[x], `cell ${x},${y}`).toBe(".");
    // The hole is enclosed by beads: walking from it over empty cells never reaches the grid's border.
    const seen = new Set<string>();
    const stack: [number, number][] = [[cx, cy]];
    let escapes = false;
    while (stack.length > 0) {
      const [x, y] = stack.pop() as [number, number];
      if (x < 0 || y < 0 || x >= g.width || y >= g.height) {
        escapes = true;
        continue;
      }
      if (seen.has(`${x},${y}`) || g.rows[y]?.[x] !== ".") continue;
      seen.add(`${x},${y}`);
      stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
    }
    expect(escapes).toBe(false);
    expect(seen.size).toBeGreaterThan(0);
  });

  test("③ palette colors within ΔE 20 of the background are left out; the near-background subject maps elsewhere", () => {
    // Without the exclusion the pink-purple would map to purple (w), which is ΔE < 20 from magenta.
    const lab = rgbToLab(...PINK_PURPLE);
    const nearest = PALETTE_LAB.reduce(
      (best, p, i) => (deltaE2000(lab, p) < deltaE2000(lab, PALETTE_LAB[best] as typeof p) ? i : best),
      0,
    );
    expect(PALETTE[nearest]?.key).toBe("w");
    expect(deltaE2000(lab, rgbToLab(...MAGENTA))).toBeGreaterThan(12);

    const a = assessImage(nearBackground(), S17);
    expect(a.excluded).toEqual(["w"]);
    expect(a.problems).toEqual([]);
    const g = a.chosen?.grid as Grid;
    expect(count(g, "w")).toBe(0);
    expect(count(g, "l")).toBeGreaterThan(count(g, "r") / 2);
    expect(colorSet(g)).toEqual(new Set(["r", "l", "o"]));
  });

  test("the rasterized trial strawberry (magenta, single subject): 17×18 with margins, three colors, high fidelity", () => {
    const a = assessImage(fixture("subject-strawberry-17x18.png"), S17);
    expect(a.problems).toEqual([]);
    const g = a.chosen?.grid as Grid;
    expect([g.width, g.height]).toEqual([17, 18]);
    expect(colorSet(g)).toEqual(new Set(["j", "k", "q"]));
    expect(beadsOf(g)).toBeLessThan(17 * 18);
    expect(a.chosen?.fidelity).toBeGreaterThan(0.9);
    // Accent colors: fewer beads than Smax 15 (the stem and leaves; the red berry is far more).
    expect(a.chosen?.accents).toEqual(
      [...colorSet(g)].sort().flatMap((k) => (count(g, k) < 15 ? [{ key: k, beads: count(g, k) }] : [])),
    );
    expect(a.chosen?.accents.map((c) => c.key)).not.toContain("j");
  });

  test("more colors than the upper limit merge down to it with the boundary-weighted criterion", () => {
    const six: Rgb[] = [hex("j"), hex("u"), hex("o"), hex("q"), hex("w"), hex("l")];
    const a = assessImage(sectors(six), S17);
    expect(a.problems).toEqual([]);
    expect(a.chosen?.quantized_colors).toBe(6);
    expect(colorSet(a.chosen?.grid as Grid).size).toBe(4);
    expect(a.chosen?.merges.map((m) => m.colors)).toEqual([5, 4]);
    const steps = a.chosen?.merges ?? [];
    expect(steps.every((s) => s.fidelity > 0 && s.fidelity < 1)).toBe(true);
    // The artwork fidelity is the pixel agreement after merging (merged colors are compared after recoloring).
    expect(a.chosen?.fidelity).toBeGreaterThan(0.85);
  });
});

describe("full scene (24×28 and up): no background removed, centered crop", () => {
  test("the rasterized trial snow night (24×28): every cell a bead, the scene's six colors, no merge", () => {
    // Six colors are below the 24×28 floor of 12 (R43): refused for real, pipeline checked with the floor lowered.
    expect(assessImage(fixture("scene-snowman-24x28.png"), S24).problems).toEqual([
      "颜色不足：6 色，24×28 至少 12 色；请换主题（更多色块的题材）或换更小的尺寸",
    ]);
    const a = assessImage(fixture("scene-snowman-24x28.png"), S24_LOOSE);
    expect(a.problems).toEqual([]);
    expect(a.excluded).toEqual([]);
    expect(a.subject_share).toBeNull();
    const g = a.chosen?.grid as Grid;
    expect([g.width, g.height]).toEqual([24, 28]);
    expect(beadsOf(g)).toBe(24 * 28);
    expect(colorSet(g)).toEqual(new Set(["a", "d", "j", "o", "v", "x"]));
    expect(a.chosen?.merges).toEqual([]);
    // Navy night sky on top, lavender snow at the bottom.
    expect(g.rows[0]?.[0]).toBe("v");
    expect(g.rows[27]).toBe("x".repeat(24));
    expect(a.chosen?.fidelity).toBeGreaterThan(0.95);
  });

  test("the rasterized trial island (38×52 on a 2:3 canvas): the centered crop drops the bands above and below", () => {
    const a = assessImage(fixture("scene-island-38x52.png"), S38);
    expect(a.problems).toEqual([]);
    expect(a.frame?.w).toBeCloseTo(512, 6);
    expect(a.frame?.h).toBeCloseTo((512 * 52) / 38, 6);
    const g = a.chosen?.grid as Grid;
    expect([g.width, g.height, beadsOf(g)]).toEqual([38, 52, 38 * 52]);
    expect(colorSet(g).size).toBe(16);
    expect(a.chosen?.merges).toEqual([]);
    // Accent colors (fewer beads than Smax 45) are kept, not merged.
    expect(a.chosen?.accents.map((c) => c.key)).toEqual([...colorSet(g)].sort().filter((k) => count(g, k) < 45));
    expect(a.chosen?.accents.length).toBeGreaterThan(0);
  });

  test("nine cuts are tried; a picture drawn a third of a cell off is cut where it lines up", () => {
    const off = stripes(S24_LOOSE, ["j", "u", "o", "q"], 12, 4);
    const a = assessImage(off, S24_LOOSE);
    expect(a.cuts.map((c) => c.shift)).toEqual(CUT_SHIFTS);
    expect(a.chosen?.shift).toEqual([1, 0]);
    const best = a.cuts.find((c) => c.shift[0] === 1 && c.shift[1] === 0);
    expect(best?.agreement).toBe(1);
    expect(a.cuts[0]?.agreement).toBeLessThan(1);
    expect(a.chosen?.grid.rows[0]).toBe("juoq".repeat(6));
    expect(a.problems).toEqual([]);
  });

  test("fewer colors than the lower limit: refused as 「颜色不足」, naming the preset and its minimum", () => {
    const a = assessImage(stripes(S38, ["j", "u", "o"], 10), S38);
    expect(a.problems).toEqual(["颜色不足：3 色，38×52 至少 16 色；请换主题（更多色块的题材）或换更小的尺寸"]);
    expect(a.checks.find((c) => c.id === "COLORS")).toMatchObject({
      ok: false,
      actual: "3（颜色不足）",
      expected: "16–20",
    });
  });

  test("a scene drawn as a cut-out subject on magenta, white or transparency is refused", () => {
    expect(assessImage(snowman(), S24).problems).toEqual([
      "画成了单主体留白图：四边主导色品红（#ff00ff）占边缘 100%，铺满构图要求低于 90%",
    ]);
    expect(assessImage(sectors([hex("j"), hex("u"), hex("o"), hex("q")]), S24).problems).toEqual([
      "画成了单主体留白图：四边主导色近白（#ffffff）占边缘 100%，铺满构图要求低于 90%",
    ]);
    const size = 64;
    const data = new Uint8Array(size * size * 4);
    for (let y = 16; y < 48; y++) for (let x = 16; x < 48; x++) data.set([224, 51, 46, 255], (y * size + x) * 4);
    expect(assessImage(encodePng({ width: size, height: size, data }), S24).problems).toEqual([
      "画成了单主体留白图：四边主导色透明占边缘 100%，铺满构图要求低于 90%",
    ]);
  });
});

describe("admission for the preset (B2-0005 §5)", () => {
  test("each condition is reported with its rule and the actual value", () => {
    const ok = grid(["jjuu", "ooqq"]);
    const s = { ...S24_LOOSE, width: 4, height: 2 };
    expect(admissionChecks(ok, s).map((c) => [c.id, c.title, c.ok])).toEqual([
      ["SIZE", "尺寸", true],
      ["COLORS", "颜色数", true],
      ["EMPTY", "空格", true],
      ["EXIT", "能出珠", true],
    ]);
    expect(admissionChecks(ok, S24).find((c) => c.id === "SIZE")).toMatchObject({
      ok: false,
      actual: "4×2",
      expected: "24×28",
    });
    expect(admissionChecks(grid(["jjuu", "oo.q"]), s).find((c) => c.id === "EMPTY")).toMatchObject({
      ok: false,
      actual: "1 格",
      expected: "不允许（铺满）",
    });
    const subject = { ...S17, width: 4, height: 2 };
    expect(admissionChecks(grid(["jj..", "...."]), subject).find((c) => c.id === "EMPTY")?.ok).toBe(true);
    expect(admissionChecks(grid(["jjuu", "...."]), subject).find((c) => c.id === "EXIT")?.ok).toBe(true);
    // A bead reaches the bottom edge through empty cells.
    expect(
      admissionChecks(grid(["jjjj", "j..j", "...."]), { ...subject, height: 3 }).find((c) => c.id === "EXIT")?.ok,
    ).toBe(true);
    expect(admissionChecks(grid(["....", "...."]), subject).find((c) => c.id === "EXIT")?.ok).toBe(false);
    const many = grid(["abcde"]);
    expect(admissionChecks(many, { ...subject, width: 5, height: 1 }).find((c) => c.id === "COLORS")).toMatchObject({
      ok: false,
      actual: "5（颜色太多）",
    });
  });
});

describe("rejections, pick and determinism", () => {
  test("a background that is not one flat color is refused at step 1", () => {
    const a = assessImage(gradient(), S17);
    expect(a.problems).toEqual([expect.stringMatching(/^背景不是纯色：边缘与主导色同色的比例 [\d.]+%，至少 70%$/)]);
    expect(a.cuts).toEqual([]);
  });

  test("a subject under 4% of the picture is refused at step 2", () => {
    const a = assessImage(tiny(), S17);
    expect(a.problems).toEqual([expect.stringMatching(/^主体太小：占画面 [\d.]+%，至少 4%$/)]);
  });

  test("an unreadable file is a reason, not a throw", () => {
    expect(assessImage(Uint8Array.of(1, 2, 3), S17).problems).toEqual([
      expect.stringMatching(/^图片无法读取（PNG_SIGNATURE）/),
    ]);
  });

  test("a transparent background (single subject): transparent pixels are background, no palette color left out", () => {
    const size = 128;
    const data = new Uint8Array(size * size * 4);
    for (let y = 32; y < 96; y++)
      for (let x = 32; x < 96; x++) data.set(x < 64 ? [224, 51, 46, 255] : [47, 111, 214, 255], (y * size + x) * 4);
    for (let y = 80; y < 96; y++) for (let x = 32; x < 96; x++) data.set([249, 210, 43, 255], (y * size + x) * 4);
    const a = assessImage(encodePng({ width: size, height: size, data }), S17);
    expect(a.background).toEqual({ kind: "TRANSPARENT", hex: null, purity: 1 });
    expect(a.excluded).toEqual([]);
    expect(a.problems).toEqual([]);
  });

  test("the same bytes and preset give the same assessment", () => {
    const bytes = fixture("scene-snowman-24x28.png");
    expect(assessImage(bytes, S24)).toEqual(assessImage(Uint8Array.from(bytes), S24));
    expect(assessImage(donut(), S17)).toEqual(assessImage(donut(), S17));
  });

  test("the pick: admitted only; more colors first, then higher fidelity, then the earlier one", () => {
    const [snow, berry, bad] = [
      assessImage(snowman(), S17),
      assessImage(fixture("subject-strawberry-17x18.png"), S17),
      assessImage(gradient(), S17),
    ];
    expect(colorSet(snow.chosen?.grid as Grid).size).toBe(4);
    expect(colorSet(berry.chosen?.grid as Grid).size).toBe(3);
    expect(chooseCandidate([berry, snow])).toBe(1);
    expect(chooseCandidate([bad, berry])).toBe(1);
    expect(chooseCandidate([bad])).toBeNull();
    const withFidelity = (a: Assessment, fidelity: number): Assessment => ({
      ...a,
      chosen: { ...(a.chosen as NonNullable<Assessment["chosen"]>), fidelity },
    });
    expect(chooseCandidate([withFidelity(snow, 0.8), withFidelity(snow, 0.9)])).toBe(1);
    expect(chooseCandidate([withFidelity(snow, 0.9), withFidelity(snow, 0.9)])).toBe(0);
  });

  test("the artwork-stage merge is mergeToN to the upper limit (one implementation)", () => {
    const a = assessImage(sectors([hex("j"), hex("u"), hex("o"), hex("q"), hex("w"), hex("l")]), S17);
    const steps = a.chosen?.merges ?? [];
    // Re-merging the result to the same limit is a no-op, and merging further continues from it.
    expect(mergeToN(a.chosen?.grid as Grid, 4).steps).toEqual([]);
    expect(steps.map((s) => s.deltaE)).toEqual(
      steps.map((s) =>
        paletteDistance(
          PALETTE.findIndex((c) => c.key === s.pair[0]),
          PALETTE.findIndex((c) => c.key === s.pair[1]),
        ),
      ),
    );
  });
});
