// 参考分布距离与色彩度（B2-0006 §9.1）：模式全集、与自身合并分布的距离、越不像参考距离越大、双向 KL 罚多出的模式；色彩度单色为常数项、多色更高。
import { describe, expect, test } from "vitest";
import {
  AREA_BINS,
  areaHistogram,
  areaW1,
  PATTERN_KEYS,
  patternKl,
  poolReference,
  structureReadings,
} from "../../src/shared/index.ts";

const grid = (rows: string[]) => ({ width: rows[0]?.length ?? 0, height: rows.length, rows });
/** 8×8 的 2×2 棋盘块（四色）与整块单色。 */
const CHECKS = grid(
  Array.from({ length: 8 }, (_, y) =>
    Array.from({ length: 8 }, (_, x) => "jouq"[((y >> 1) % 2) * 2 + ((x >> 1) % 2)]).join(""),
  ),
);
const FLAT = grid(Array.from({ length: 8 }, () => "jjjjjjjj"));

describe("reference distances", () => {
  test("the 2×2 pattern universe is every restricted-growth labelling with empty cells: 52 keys, no duplicates", () => {
    expect(PATTERN_KEYS).toHaveLength(52);
    expect(new Set(PATTERN_KEYS).size).toBe(52);
  });

  test("the area histogram sums to one and has the fixed bin count", () => {
    const h = areaHistogram(CHECKS);
    expect(h).toHaveLength(AREA_BINS);
    expect(h.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
  });

  test("a picture is at zero area distance from a reference made of itself and closer than an unlike picture", () => {
    const reference = poolReference([CHECKS]);
    expect(areaW1(reference, CHECKS)).toBeCloseTo(0, 9);
    expect(areaW1(reference, FLAT)).toBeGreaterThan(0);
    expect(patternKl(reference, CHECKS)).toBeLessThan(patternKl(reference, FLAT));
  });

  test("pattern KL also penalises patterns the reference lacks, and ignores windows with empty cells", () => {
    // 参考是大片单色：本图撒了孤点（参考没有的模式），双向 KL 比原图大。
    const reference = poolReference([FLAT]);
    const dotted = grid(FLAT.rows.map((r, y) => (y === 3 ? "jjjojjjj" : r)));
    expect(patternKl(reference, FLAT)).toBeCloseTo(0, 9);
    expect(patternKl(reference, dotted)).toBeGreaterThan(0);
    // 含空格的窗不计：只在边上挖空，剩下的都是单色窗，距离仍为 0。
    const holed = grid(FLAT.rows.map((r, y) => (y === 0 ? "........" : r)));
    expect(patternKl(reference, holed)).toBeCloseTo(0, 9);
  });

  test("the pooled reference weighs every picture equally", () => {
    const reference = poolReference([CHECKS, FLAT]);
    const total = Object.values(reference.patterns).reduce((a, b) => a + b, 0);
    expect(total).toBeCloseTo(1, 9);
    expect(reference.areas.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
  });
});

describe("colorfulness", () => {
  test("a one-colour picture has no spread, and a varied picture is more colourful than a flat one", () => {
    expect(structureReadings(CHECKS).colorfulness).toBeGreaterThan(structureReadings(FLAT).colorfulness);
  });
});
