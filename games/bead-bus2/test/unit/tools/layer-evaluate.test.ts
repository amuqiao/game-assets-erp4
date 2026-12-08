// 工具「评估角色层与背景」（B2-0017 §3、§4）：与落件时的判定一致；尺寸不是预设、背景有空格在入参校验就拒掉。
import { invokeTool } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { assessBackdrop } from "../../../src/server/art/backdrop.ts";
import { assessSprite } from "../../../src/server/art/sprite.ts";
import { layerEvaluateTool } from "../../../src/server/tools/layer-evaluate.ts";
import { outlinedSpriteGrid } from "../chains/pixel-openai/render.ts";

const sprite = outlinedSpriteGrid(38, 52);
const backdrop = Array.from({ length: 52 }, (_, y) => (y % 13 < 6 ? "t" : "u").repeat(38));

describe("layer_evaluate", () => {
  test("a sprite gets the sprite assessment plus its coverage", () => {
    const a = assessSprite(sprite, 0.9);
    expect(
      invokeTool(layerEvaluateTool, { kind: "sprite", size: "s38x52", rows: sprite.rows, fidelity: 0.9 }),
    ).toMatchObject({
      kind: "OK",
      output: { hit: a.hit, loss: a.loss, values: { ...a.values, coverage: expect.any(Number) }, gaps: a.gaps },
    });
  });

  test("a backdrop gets the backdrop assessment; the recorded-only reading has no gap", () => {
    const a = assessBackdrop({ width: 38, height: 52, rows: backdrop }, 0.9);
    const r = invokeTool(layerEvaluateTool, { kind: "backdrop", size: "s38x52", rows: backdrop, fidelity: 0.9 });
    expect(r).toMatchObject({ kind: "OK", output: { hit: a.hit, loss: a.loss, values: a.values } });
    expect(r.kind === "OK" && "mean_region" in (r.output as { gaps: object }).gaps).toBe(false);
  });

  test("a grid not of the preset size, or a backdrop with empty cells, is refused", () => {
    const small = outlinedSpriteGrid(28, 44).rows;
    expect(invokeTool(layerEvaluateTool, { kind: "sprite", size: "s38x52", rows: small, fidelity: 0.9 }).kind).not.toBe(
      "OK",
    );
    const holed = backdrop.map((row, y) => (y === 3 ? `..${row.slice(2)}` : row));
    expect(
      invokeTool(layerEvaluateTool, { kind: "backdrop", size: "s38x52", rows: holed, fidelity: 0.9 }).kind,
    ).not.toBe("OK");
  });
});
