// 颜色合并（B2-0005 §4.1，R7、R28、R31）：「色差 × 边界惩罚」的读数（共享边、周长、接触率、代价）、不接触的近色先合并、
// 相邻色保留、少并多、不因珠子少而合并、合并到 N 的每步保真分与确定性。
import { describe, expect, test } from "vitest";
import { BOUNDARY_PENALTY, type Grid, mergeToN, pairReadings, paletteDistance } from "../../src/server/index.ts";
import { PALETTE } from "../../src/shared/index.ts";

const grid = (rows: string[]): Grid => ({ width: rows[0]?.length ?? 0, height: rows.length, rows });
const idx = (key: string) => PALETTE.findIndex((c) => c.key === key);
const dE = (a: string, b: string) => paletteDistance(idx(a), idx(b));
const colorsOf = (g: Grid) => new Set(g.rows.join("").replaceAll(".", "")).size;
const beadsOf = (g: Grid) => g.rows.join("").replaceAll(".", "").length;
const reading = (g: Grid, a: string, b: string) => pairReadings(g).find((r) => r.pair.join("") === a + b);

describe("pair readings: shared edges, perimeters, contact ratio and cost", () => {
  test("two side-by-side columns: L = 2, P = 6 each (frame edges count), r = 1/3, cost = ΔE × 2", () => {
    const r = reading(grid(["ab", "ab"]), "a", "b");
    expect(r?.r).toBeCloseTo(1 / 3, 12);
    expect(r?.deltaE).toBe(dE("a", "b"));
    expect(r?.cost).toBeCloseTo(dE("a", "b") * (1 + BOUNDARY_PENALTY / 3), 12);
  });

  test("a color wholly enclosed by another has r = 1; colors that do not touch have r = 0 and cost = ΔE", () => {
    expect(reading(grid(["aaa", "aba", "aaa"]), "a", "b")?.r).toBe(1);
    const apart = reading(grid(["a.b"]), "a", "b");
    expect(apart).toEqual({ pair: ["a", "b"], deltaE: dE("a", "b"), r: 0, cost: dE("a", "b") });
  });

  test("empty cells count toward the perimeter but are no color", () => {
    // a: three cells in an L (P = 8); b one cell sharing two edges with a, with the frame on its right and an
    // empty cell below (P = 4): r = 2 ÷ min(8, 4).
    const r = reading(grid(["aa", "ab", ".."]), "a", "b");
    expect(r?.r).toBeCloseTo(2 / 4, 12);
    expect(pairReadings(grid(["a.", ".."]))).toEqual([]);
  });
});

describe("mergeToN: the criterion", () => {
  // Blue (J) background; rose (g) sun touching watermelon red (h); green (A) bush and grass green (B) bush far apart.
  const scene = grid(["JJJJJJJJ", "JgghhJJJ", "JgghhJJJ", "JJJJJJJJ", "JAAJJBBB", "JAAJJBBB"]);

  test("colors that do not touch merge before a nearer pair that shares a boundary", () => {
    // Rose–watermelon red is the nearest pair here, yet it touches; green–grass green is farther apart in color but never touch.
    expect(dE("g", "h")).toBeLessThan(dE("A", "B"));
    const all = pairReadings(scene);
    const nearest = all.reduce((best, r) => (r.deltaE < best.deltaE ? r : best));
    expect(nearest.pair).toEqual(["g", "h"]);
    expect(reading(scene, "g", "h")?.r).toBeCloseTo(2 / 8, 12);
    expect(reading(scene, "A", "B")?.r).toBe(0);

    expect(colorsOf(scene)).toBe(5);
    const merged = mergeToN(scene, 4);
    expect(merged.steps).toHaveLength(1);
    const [step] = merged.steps;
    // The fewer beads (green, 4) merge into the more (grass green, 6); the sun keeps its two colors.
    expect(step).toMatchObject({ pair: ["A", "B"], from: "A", into: "B", r: 0, changedCells: 4, colors: 4 });
    expect(step?.cost).toBe(dE("A", "B"));
    expect(step?.fidelity).toBeCloseTo(1 - 4 / beadsOf(scene), 12);
    expect(merged.grid.rows).toEqual(["JJJJJJJJ", "JgghhJJJ", "JgghhJJJ", "JJJJJJJJ", "JBBJJBBB", "JBBJJBBB"]);
  });

  test("the touching pair waits until it is the cheapest; equal beads merge the later color into the earlier", () => {
    const merged = mergeToN(scene, 3);
    expect(merged.steps.map((s) => [s.pair.join(""), s.from, s.into])).toEqual([
      ["AB", "A", "B"],
      ["gh", "h", "g"],
    ]);
    expect(merged.steps[1]?.r).toBeCloseTo(2 / 8, 12);
  });

  test("equal bead counts: the later palette color merges into the earlier one", () => {
    const merged = mergeToN(grid(["ff.ww"]), 1);
    expect(merged.steps.map((s) => [s.from, s.into])).toEqual([["w", "f"]]);
    expect(merged.grid.rows).toEqual(["ff.ff"]);
    expect(merged.recolor[idx("w")]).toBe(idx("f"));
  });

  test("near colors in one picture merge even under the limit; the fewer beads go into the more", () => {
    // Grey white (e, 6 beads) and pure white (f, 2 beads) are both in the palette but too close for one picture.
    const g = grid(["JJJJ", "Jeee", "Jeee", "JffJ"]);
    const merged = mergeToN(g, 10);
    expect(merged.steps.map((s) => [s.from, s.into])).toEqual([["f", "e"]]);
    expect(merged.grid.rows).toEqual(["JJJJ", "Jeee", "Jeee", "JeeJ"]);
  });

  test("a color is never merged for having few beads: a one-bead accent stays while it fits", () => {
    // Five colors, limit 5: nothing merges, though the yellow accent has a single bead.
    const g = grid(["JJJJJJ", "JaaaaJ", "JaxaaJ", "JllllJ", "JggggJ"]);
    expect(mergeToN(g, 5)).toEqual({ grid: g, steps: [], recolor: PALETTE.map((_, i) => i) });
    // Limit 4: the merge picks by cost, not by beads — the one-bead yellow survives.
    const four = mergeToN(g, 4);
    expect(four.steps[0]?.from).not.toBe("x");
    expect(four.grid.rows.join("")).toContain("x");
  });
});

describe("mergeToN: steps, fidelity and determinism", () => {
  const picture = grid([
    "KKKKKKKKKK",
    "KKffKKKxxK",
    "KfffKKKxxK",
    "KKKKKKKKKK",
    "BBBBAAABBB",
    "ByyyBBAABB",
    "sssstttsss",
    "ssoossssss",
  ]);

  test("each step records the pair, ΔE, r, cost, changed cells, colors after and fidelity; beads are kept", () => {
    const before = colorsOf(picture);
    const merged = mergeToN(picture, 4);
    expect(colorsOf(merged.grid)).toBe(4);
    expect(merged.steps).toHaveLength(before - 4);
    expect(beadsOf(merged.grid)).toBe(beadsOf(picture));
    merged.steps.forEach((s, i) => {
      expect(s.colors).toBe(before - i - 1);
      expect(s.cost).toBeCloseTo(s.deltaE * (1 + BOUNDARY_PENALTY * s.r), 12);
      expect(s.deltaE).toBe(paletteDistance(idx(s.pair[0]), idx(s.pair[1])));
      expect(idx(s.pair[0])).toBeLessThan(idx(s.pair[1]));
      expect(s.pair).toContain(s.from);
      expect(s.pair).toContain(s.into);
      // Fidelity: share of bead cells still equal to the input after this step.
      const after = mergeToN(picture, s.colors).grid.rows.join("");
      const input = picture.rows.join("");
      const same = [...input].filter((c, k) => c !== "." && after[k] === c).length;
      expect(s.fidelity).toBe(same / beadsOf(picture));
      expect(s.changedCells).toBe(
        [...(i === 0 ? input : mergeToN(picture, s.colors + 1).grid.rows.join(""))].filter((c) => c === s.from).length,
      );
    });
    // Fidelity never rises.
    for (let i = 1; i < merged.steps.length; i++)
      expect(merged.steps[i]?.fidelity).toBeLessThanOrEqual(merged.steps[i - 1]?.fidelity as number);
  });

  test("merging to N in one call equals merging step by step (the admission stage reuses the artwork stage)", () => {
    const direct = mergeToN(picture, 3);
    const viaUpper = mergeToN(mergeToN(picture, 6).grid, 3);
    expect(viaUpper.grid).toEqual(direct.grid);
    expect(mergeToN(picture, 6).steps.map((s) => s.pair)).toEqual(direct.steps.slice(0, -3).map((s) => s.pair));
  });

  test("deterministic: the same grid and N give the same result; N at or above the color count changes nothing", () => {
    expect(mergeToN(picture, 3)).toEqual(mergeToN(grid([...picture.rows]), 3));
    const kept = mergeToN(picture, colorsOf(picture));
    expect(kept.steps).toEqual([]);
    expect(kept.grid).toEqual(picture);
    expect(mergeToN(picture, 1).grid.rows.join("").replaceAll(".", "")).toMatch(/^(.)\1*$/);
  });

  test("bad input fails loudly: N not a positive integer, unknown keys, ragged rows", () => {
    expect(() => mergeToN(picture, 0)).toThrow("positive integer");
    expect(() => mergeToN(picture, 2.5)).toThrow("positive integer");
    expect(() => mergeToN(grid(["a?"]), 1)).toThrow("unknown color key ?");
    expect(() => mergeToN({ width: 3, height: 1, rows: ["aa"] }, 1)).toThrow("expected 3");
  });
});
