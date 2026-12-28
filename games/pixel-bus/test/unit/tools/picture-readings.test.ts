// 工具「画面读数」（ADR-0027 §8）：与出画管线调用的算法口径一致；入参校验把形状错误指到具体行，不让算法抛错。
// 拔掉这个工具时连同本文件一起删。
import { invokeTool } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { referenceDistances } from "../../../src/server/art/reference.ts";
import { pictureReadingsTool } from "../../../src/server/tools/picture-readings.ts";
import { textureOf } from "../../../src/shared/artwork/texture.ts";
import { pictureReadings } from "../../../src/shared/features/picture.ts";
import { structureReadings } from "../../../src/shared/features/structure.ts";

/** 12×10：上半红黄两块，下半蓝绿相间，左上角两格空。 */
const rows = Array.from({ length: 10 }, (_, y) =>
  Array.from({ length: 12 }, (_, x) => {
    if (y === 0 && x < 2) return ".";
    if (y < 5) return x < 6 ? "j" : "o";
    return (x + y) % 3 === 0 ? "q" : "u";
  }).join(""),
);

describe("picture_readings", () => {
  test("gives the same readings as the algorithm the art pipeline calls", () => {
    const r = pictureReadings({ width: 12, height: 10, rows }, 15);
    const s = structureReadings({ width: 12, height: 10, rows });
    const t = textureOf({ width: 12, height: 10, rows });
    const d = referenceDistances({ width: 12, height: 10, rows });
    expect(invokeTool(pictureReadingsTool, { rows, seat_cap: 15 })).toEqual({
      kind: "OK",
      output: {
        choice: r.choice,
        band_choice: r.bandChoice,
        narrow: r.narrow,
        occluded_share: r.occludedShare,
        top_region: r.topRegion,
        big_share: r.bigShare,
        noise: r.noise,
        row_colors: r.rowColors,
        locked: r.locked,
        leak: r.leak,
        region_cv: s.regionCv,
        max_gate_share: s.maxGateShare,
        lock_depth: s.lockDepth,
        color_entropy: s.colorEntropy,
        outline_coverage: s.outlineCoverage,
        colorfulness: s.colorfulness,
        mean_region: t.meanRegion,
        edge_density: t.edgeDensity,
        pattern_kl: d.patternKl,
        area_w1: d.areaW1,
      },
    });
  });

  test("a row of another width or with an unknown key is rejected at that row, never reaching the algorithm", () => {
    const bad = rows.map((row, y) => (y === 2 ? `${row}j` : y === 4 ? `Z${row.slice(1)}` : row));
    const result = invokeTool(pictureReadingsTool, { rows: bad, seat_cap: 15 });
    expect(result.kind).toBe("INPUT_INVALID");
    if (result.kind !== "INPUT_INVALID") return;
    expect(result.issues.map((i) => i.path.join("/")).sort()).toEqual(["rows/2", "rows/4"]);
  });

  test("an empty picture is rejected before the algorithm runs", () => {
    expect(invokeTool(pictureReadingsTool, { rows: [".."], seat_cap: 15 }).kind).toBe("INPUT_INVALID");
  });
});
