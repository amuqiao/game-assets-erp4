// 画作特征（B2-0006）：静态剥层（层号、每层每色、每色层统计）、遮挡度、颜色依赖（边、互等环、深度）、难度上限估计
// （单列可强制顺序时与车位压力一致，其余只会偏乐观）；纯函数、确定。
import { describe, expect, test } from "vitest";
import {
  artworkFeatures,
  Board,
  beadCounts,
  ceilingDock,
  colorDependencies,
  deriveFleet,
  dockPressure,
  Geometry,
  OCCLUSION_SCALE,
  occludedColors,
  occlusion,
  SIZE_PRESETS,
  staticPeel,
} from "../../src/shared/index.ts";
import { PRESET_SIZES, presetGrid } from "./support/presets.ts";

const geo = (rows: readonly string[]) => new Geometry((rows[0] as string).length, rows.length, rows);

describe("static peel", () => {
  test("layers open from the bottom edge; each layer counts its colours; per-colour shallowest, median, deepest", () => {
    const g = geo(["aab", "a.b", "bba"]);
    const peel = staticPeel(g);
    // Layer 0: the bottom row (b b a). Opening it connects the empty centre to the bottom edge, so layer 1 is every
    // bead next to the centre (a (0,1), a (1,0), b (1,2)); layer 2 is the two top corners.
    expect(peel.layers).toBe(3);
    expect(Array.from(peel.cellLayer)).toEqual([2, 1, 2, 1, -1, 1, 0, 0, 0]);
    expect(peel.perLayer).toEqual([
      [1, 2],
      [2, 1],
      [1, 1],
    ]);
    expect(peel.colors).toEqual([
      { shallowest: 0, median: 1, deepest: 2, span: 2 },
      { shallowest: 0, median: 0, deepest: 2, span: 2 },
    ]);
  });
});

describe("occlusion and dependencies", () => {
  test("a colour behind another is fully occluded and depends on it; interleaved colours wait for each other", () => {
    const stacked = geo(["a", "b"]);
    expect(occlusion(stacked)).toEqual([OCCLUSION_SCALE, 0]);
    expect(occludedColors(stacked)).toEqual(["a"]);
    expect(colorDependencies(stacked)).toEqual({ edges: [{ from: "a", to: "b", beads: 1 }], cycles: 0, depth: 2 });
    const checker = geo(["ab", "ba"]);
    expect(occlusion(checker)).toEqual([512, 512]);
    expect(colorDependencies(checker)).toEqual({
      edges: [
        { from: "a", to: "b", beads: 2 },
        { from: "b", to: "a", beads: 2 },
      ],
      cycles: 1,
      depth: 2,
    });
    expect(colorDependencies(geo(["ab"]))).toEqual({ edges: [], cycles: 0, depth: 0 });
  });
});

describe("ceiling estimate", () => {
  test("one column forces the order: the estimate equals the dock pressure of the worst order", () => {
    const g = geo(["a", "b", "c"]);
    const fleet = deriveFleet(beadCounts(["a", "b", "c"]), 15);
    expect(ceilingDock(g, fleet, staticPeel(g))).toBe(3);
    const board = Board.of({ width: 1, height: 3, rows: ["a", "b", "c"], columns: [[...fleet]] });
    expect(dockPressure(board, 10_000)).toMatchObject({ docks: 3 });
    // Never above five.
    const tall = ["a", "b", "c", "d", "e", "f", "g"];
    const tallFleet = deriveFleet(beadCounts(tall), 15);
    expect(ceilingDock(geo(tall), tallFleet, staticPeel(geo(tall)))).toBe(5);
  });

  test("features of the five preset fixtures are deterministic and consistent", () => {
    for (const size of PRESET_SIZES) {
      const grid = presetGrid(size);
      const seatCap = (SIZE_PRESETS.find((p) => p.key === size) as { seatCap: number }).seatCap;
      const f = artworkFeatures(grid, seatCap);
      expect(artworkFeatures(grid, seatCap)).toEqual(f);
      const counts = beadCounts(grid.rows);
      expect(f.colors.map((c) => c.key)).toEqual(Object.keys(counts).sort());
      expect(f.perLayer.reduce((sum, layer) => sum + layer.reduce((s, x) => s + x, 0), 0)).toBe(
        Object.values(counts).reduce((s, b) => s + b, 0),
      );
      expect(f.layers).toBe(f.perLayer.length);
      expect(f.occludedColors).toBe(f.colors.filter((c) => c.occlusion > 0).length);
      expect(f.occludedCars).toBe(f.colors.filter((c) => c.occlusion > 0).reduce((s, c) => s + c.cars, 0));
      expect(f.ceilingDock).toBeGreaterThanOrEqual(1);
      expect(f.ceilingDock).toBeLessThanOrEqual(5);
      expect(f.trapPotential).toBe(f.dependencyCycles + f.occludedColors);
    }
  });
});
