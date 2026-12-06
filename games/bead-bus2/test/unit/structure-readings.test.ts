// 结构读数（B2-0016 §3）：嵌套的单色环一层层锁住里面；某层开口就少一层；单色墙挡住的珠子取各色最大；块大小悬殊。
import { describe, expect, test } from "vitest";
import { structureReadings } from "../../src/shared/index.ts";

// 背景 a（底行全是它，算前排色）包着一圈 b，里面一圈 c，正中一颗 d：63 颗珠子。
const NESTED = ["aaaaaaa", "abbbbba", "abcccba", "abcdcba", "abcccba", "abbbbba", "aaaaaaa", "aaaaaaa", "aaaaaaa"];
const read = (rows: string[]) => structureReadings({ width: rows[0]?.length ?? 0, height: rows.length, rows });
const withCell = (rows: string[], x: number, y: number, c: string) =>
  rows.map((r, i) => (i === y ? r.slice(0, x) + c + r.slice(x + 1) : r));

describe("structure readings", () => {
  test("two nested one-color rings lock the centre twice; the outer ring walls off everything inside it", () => {
    const r = read(NESTED);
    expect(r.nesting).toBe(2);
    expect(r.wallShare).toBeCloseTo(9 / 63, 3);
  });

  test("opening the outer ring removes one layer and the widest wall becomes the inner ring", () => {
    const r = read(withCell(NESTED, 3, 5, "a"));
    expect(r.nesting).toBe(1);
    expect(r.wallShare).toBeCloseTo(1 / 63, 3);
  });

  test("a picture with no enclosure has no nesting and no wall", () => {
    const r = read(["abab", "abab", "abab", "abab"]);
    expect(r.nesting).toBe(0);
    expect(r.wallShare).toBe(0);
  });

  test("equal blocks have no spread; unequal blocks do", () => {
    expect(read(["aabb", "aabb"]).regionCv).toBe(0);
    expect(read(["aaab", "aaaa"]).regionCv).toBeGreaterThan(0);
  });
});
