// 工具「评估画作」（B2-0016 §3）：与链路调用的评估器口径一致；网格须等于预设尺寸；保真分缺项不进损失。
import { invokeTool } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { evaluate } from "../../../src/server/art/evaluate.ts";
import { pictureModelRef } from "../../../src/server/art/picture/index.ts";
import { artworkEvaluateTool } from "../../../src/server/tools/artwork-evaluate.ts";
import { artSizeByKey } from "../../../src/shared/artwork/sizes.ts";
import { textureOf } from "../../../src/shared/artwork/texture.ts";

/** 38×52 铺满：上下两半各三条竖带，6 色。 */
const rows = Array.from({ length: 52 }, (_, y) =>
  Array.from({ length: 38 }, (_, x) => (y < 26 ? "jou" : "qwl")[Math.floor(x / 13)]).join(""),
);
const size = artSizeByKey("s38x52");

describe("artwork_evaluate", () => {
  test("gives the evaluator's verdict for the preset size", () => {
    const e = evaluate({ width: 38, height: 52, rows }, size, null);
    expect(invokeTool(artworkEvaluateTool, { rows, size: "s38x52" })).toEqual({
      kind: "OK",
      output: {
        admitted: e.problems.length === 0,
        problems: [...e.problems],
        picture: {
          model: pictureModelRef(e.picture.resolved.model),
          loss: e.picture.loss,
          hit: e.picture.hit,
          values: { ...e.picture.values, fidelity: null },
          intervals: Object.fromEntries(
            e.picture.resolved.model.keys.map((k) => [k, [...(e.picture.resolved.intervals[k] ?? [])]]),
          ),
          gaps: { ...e.picture.gaps },
        },
        structure: {
          region_cv: e.structure.regionCv,
          max_gate_share: e.structure.maxGateShare,
          lock_depth: e.structure.lockDepth,
          color_entropy: e.structure.colorEntropy,
          outline_coverage: e.structure.outlineCoverage,
          colorfulness: e.structure.colorfulness,
          edge_density: textureOf({ width: 38, height: 52, rows }).edgeDensity,
        },
        reference: { pattern_kl: e.reference.patternKl, area_w1: e.reference.areaW1 },
      },
    });
  });

  test("a missing fidelity is left out of the loss; a low one counts against it", () => {
    const missing = evaluate({ width: 38, height: 52, rows }, size, null);
    const low = evaluate({ width: 38, height: 52, rows }, size, 0);
    expect(low.picture.loss).toBeGreaterThan(missing.picture.loss);
    expect(missing.picture.gaps.fidelity).toBeUndefined();
  });

  test("a grid that is not the preset size is rejected before the evaluator runs", () => {
    const result = invokeTool(artworkEvaluateTool, { rows: rows.slice(1), size: "s38x52" });
    expect(result.kind).toBe("INPUT_INVALID");
  });
});
