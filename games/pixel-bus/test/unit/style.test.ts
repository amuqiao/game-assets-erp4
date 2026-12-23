// 画风读数（B2-0006 §9.1）：有效色数、左右镜像率、边界平均色差、硬边占比的量法。
import { describe, expect, test } from "vitest";
import { paletteDistance, styleOf } from "../../src/server/art/index.ts";
import { PALETTE } from "../../src/shared/core/palette.ts";

const grid = (rows: string[]) => ({ width: (rows[0] as string).length, height: rows.length, rows });
const idx = (key: string) => PALETTE.findIndex((c) => c.key === key);

describe("styleOf", () => {
  test("effective colors is exp(entropy): two colors used equally count as 2, one dominant color counts less", () => {
    expect(styleOf(grid(["aaff", "aaff"])).effColors).toBeCloseTo(2, 2);
    const skewed = styleOf(grid(["aaaa", "aaaf"])).effColors;
    expect(skewed).toBeGreaterThan(1);
    expect(skewed).toBeLessThan(2);
  });

  test("mirror is 1 for a left-right symmetric picture and falls when the halves differ", () => {
    expect(styleOf(grid(["affa", "JaaJ"])).mirror).toBe(1);
    expect(styleOf(grid(["afaa", "Jaaa"])).mirror).toBe(0.5);
    expect(styleOf(grid(["fJaa", "Jfaa"])).mirror).toBe(0);
  });

  test("edge ΔE averages the palette distance over unlike neighbour pairs only", () => {
    const d = paletteDistance(idx("a"), idx("f"));
    expect(styleOf(grid(["aaff", "aaff"])).edgeDe).toBeCloseTo(d, 1);
    expect(styleOf(grid(["aaaa", "aaaa"])).edgeDe).toBe(0);
  });

  test("empty cells are skipped", () => {
    const s = styleOf(grid(["a..a", "f..f"]));
    expect(s.effColors).toBeCloseTo(2, 2);
    expect(s.mirror).toBe(1);
    expect(s.edgeDe).toBeCloseTo(paletteDistance(idx("a"), idx("f")), 1);
    expect(s.hardEdges).toBe(1);
  });

  test("hard edges count beads beside a big lightness step; a hue change at the same lightness is not one", () => {
    // 黑 a 与白 f 明度差最大：每颗珠子都挨着硬边。
    expect(styleOf(grid(["afaf", "fafa"])).hardEdges).toBe(1);
    // 红 n 与蓝 J 色相不同、明度几乎相同：不是硬边。
    expect(styleOf(grid(["nJnJ", "JnJn"])).hardEdges).toBe(0);
    expect(styleOf(grid(["aaaa", "aaaa"])).hardEdges).toBe(0);
    // 只算挨着明度大跳变的珠子：左端的红只挨着红，不算；其余 3 颗挨着黑。
    expect(styleOf(grid(["nnaf"])).hardEdges).toBe(0.75);
  });
});
