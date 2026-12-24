// 程序 Q 版（B2-0016 §7）：同参数同种子同网格；铺满、调色板键合法、颜色数等于给定值；
// 给定的旋钮原样使用，不填的在推荐区间里。
import { describe, expect, test } from "vitest";
import { CHIBI_DEFAULT, CHIBI_RECOMMENDED, generateChibi } from "../../../src/server/art/chains/chibi/generate.ts";
import { chibiKnobs } from "../../../src/server/art/chains/chibi/index.ts";
import { PALETTE } from "../../../src/shared/core/palette.ts";
import { SplitMix64 } from "../../../src/shared/core/random.ts";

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
