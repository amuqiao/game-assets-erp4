// 程序 Q 版（B2-0016 §7）：同参数同种子同网格；铺满、调色板键合法、颜色数等于给定值；
// 给定的旋钮原样使用，不填的按画幅预算在推荐区间里；17×18 以原格头像保留透明边界与五官。
import { describe, expect, test } from "vitest";
import { readArtworkPng } from "../../../src/server/art/artwork-file.ts";
import { CHIBI_DEFAULT, CHIBI_RECOMMENDED, generateChibi } from "../../../src/server/art/chains/chibi/generate.ts";
import { artChibi, chibiColorRange, chibiKnobs } from "../../../src/server/art/chains/chibi/index.ts";
import { admissionChecks } from "../../../src/shared/artwork/admission.ts";
import { ART_SIZES, artSizeByKey } from "../../../src/shared/artwork/sizes.ts";
import { PALETTE } from "../../../src/shared/core/palette.ts";
import { SplitMix64 } from "../../../src/shared/core/random.ts";
import { runLeaf } from "../support/jobs.ts";

const KEYS = new Set(PALETTE.map((c) => c.key));

describe("chibi generator", () => {
  test("same knobs and seed give the same grid; the grid is full and uses palette keys", () => {
    const a = generateChibi(38, 52, CHIBI_DEFAULT, 11n).grid;
    expect(generateChibi(38, 52, CHIBI_DEFAULT, 11n).grid).toEqual(a);
    expect(a.rows).toHaveLength(52);
    for (const row of a.rows) {
      expect(row).toHaveLength(38);
      for (const c of row) expect(KEYS.has(c)).toBe(true);
    }
    expect(generateChibi(38, 52, CHIBI_DEFAULT, 12n).grid).not.toEqual(a);
  });

  test("the colour count equals the knob", () => {
    for (const colors of [10, 13, 16]) {
      const g = generateChibi(38, 52, { ...CHIBI_DEFAULT, colors }, 5n).grid;
      expect(new Set(g.rows.join("")).size).toBe(colors);
    }
  });

  test("invalid canvases and colour budgets fail explicitly", () => {
    expect(() => generateChibi(0, 52, CHIBI_DEFAULT, 1n)).toThrow(RangeError);
    for (const colors of [5, 6.5, 17])
      expect(() => generateChibi(38, 52, { ...CHIBI_DEFAULT, colors }, 1n)).toThrow(RangeError);
  });

  test("small and large canvases retain every requested colour without empty cells", () => {
    for (const [width, height] of [
      [24, 28],
      [38, 52],
    ] as const) {
      for (const colors of [6, 10, 16]) {
        for (let seed = 0n; seed < 8n; seed++) {
          const { grid } = generateChibi(width, height, { ...CHIBI_DEFAULT, colors }, seed);
          expect(new Set(grid.rows.join("")).size).toBe(colors);
          expect(grid.rows.join("")).not.toContain(".");
        }
      }
    }
  });

  test("other sizes are full too", () => {
    for (const [w, h] of [
      [38, 42],
      [30, 32],
      [24, 28],
    ] as const) {
      const g = generateChibi(w, h, CHIBI_DEFAULT, 3n).grid;
      expect(g.rows.join("")).toHaveLength(w * h);
      expect(g.rows.join("")).not.toContain(".");
    }
  });
});

describe("chibi knobs", () => {
  test("given knobs are kept; the rest fall inside the recommended ranges", () => {
    const k = chibiKnobs({ colors: 12, subject_scale: undefined, sparkle: 0.004 }, new SplitMix64(9n));
    expect(k.colors).toBe(12);
    expect(k.sparkle).toBe(0.004);
    for (const key of Object.keys(CHIBI_RECOMMENDED) as (keyof typeof CHIBI_RECOMMENDED)[]) {
      const [lo, hi] = CHIBI_RECOMMENDED[key];
      if (key === "colors" || key === "sparkle") continue;
      expect(k[key]).toBeGreaterThanOrEqual(lo);
      expect(k[key]).toBeLessThanOrEqual(hi);
    }
  });
});

describe("compact chibi portraits", () => {
  test("native tutorial portraits retain transparent margins and readable symmetric features", () => {
    const variants = new Set<string>();
    for (let seed = 0n; seed < 24n; seed++) {
      for (const colors of [2, 3, 4, 5, 6]) {
        const out = generateChibi(17, 18, { ...CHIBI_DEFAULT, colors }, seed);
        const cells = out.grid.rows.join("");
        const present = new Set(cells.replaceAll(".", ""));
        expect(admissionChecks(out.grid, artSizeByKey("s17x18")).filter((check) => !check.ok)).toEqual([]);
        expect(present.size).toBeGreaterThanOrEqual(2);
        expect(present.size).toBeLessThanOrEqual(colors);
        expect(out.grid.rows).toHaveLength(18);
        expect(out.grid.rows[0]).toBe(".".repeat(17));
        expect(out.grid.rows[17]).toBe(".".repeat(17));
        for (const row of out.grid.rows) {
          expect(row).toHaveLength(17);
          expect(row[0]).toBe(".");
          expect(row[16]).toBe(".");
          expect(row).toBe([...row].reverse().join(""));
          for (const cell of row) expect(cell === "." || KEYS.has(cell)).toBe(true);
        }
        expect(generateChibi(17, 18, { ...CHIBI_DEFAULT, colors }, seed)).toEqual(out);
        if (colors === 6) variants.add(cells);
      }
    }
    expect(variants.size).toBeGreaterThanOrEqual(6);
  });

  test("tutorial portrait budgets reject non-integral and oversized values", () => {
    for (const colors of [1, 2.5, 7])
      expect(() => generateChibi(17, 18, { ...CHIBI_DEFAULT, colors }, 1n)).toThrow(RangeError);
  });
});

describe("chibi production by size", () => {
  test("a portrait cannot consume a scene-only sparkle setting", () => {
    for (const size of ART_SIZES)
      expect(artChibi.params.safeParse({ size: size.key, sparkle: 0.01 }).success).toBe(size.composition === "SCENE");
  });
  test("all registered frames produce a valid deliverable with size-native colour budgets", async () => {
    for (const size of ART_SIZES) {
      const out = await runLeaf(artChibi, { size: size.key, seed: 7, candidates: 3, count: 1 });
      const item = out.items[0];
      expect(item, size.key).toBeDefined();
      if (!item) throw new Error("Missing chibi output");
      expect(item.attributes.size).toBe(size.key);
      const parsed = readArtworkPng(item.content.bytes);
      if ("problems" in parsed) throw new Error(parsed.problems.join(";"));
      expect(parsed.grid.width).toBe(size.width);
      expect(parsed.grid.height).toBe(size.height);
      expect(admissionChecks(parsed.grid, size).filter((check) => !check.ok)).toEqual([]);
      expect(parsed.grid.rows.join("").includes(".")).toBe(size.composition === "SUBJECT");
      expect(item.attributes.colors).toBeLessThanOrEqual(chibiColorRange(size).max);
    }
  });

  test("explicit colour limits must fit the requested frame before production", () => {
    for (const size of ART_SIZES) {
      const range = chibiColorRange(size);
      for (const colors of [range.min, range.max])
        expect(artChibi.params.safeParse({ size: size.key, colors }).success).toBe(true);
      for (const colors of [range.min - 1, range.max + 1]) {
        const rejected = artChibi.params.safeParse({ size: size.key, colors });
        expect(rejected.success).toBe(false);
        if (!rejected.success) expect(rejected.error.issues.some((issue) => issue.path.includes("colors"))).toBe(true);
      }
    }
  });
});
