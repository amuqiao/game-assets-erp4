// 工具「合成画作」（B2-0017 §5）：与合成链路调用的叠放规则一致；不合成时 problem 写原因；背景有空格在入参校验就拒掉。
import { invokeTool } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { composeLayers } from "../../../src/server/art/chains/compose/index.ts";
import { artworkComposeTool } from "../../../src/server/tools/artwork-compose.ts";

const sprite = ["......", "..jj..", "..jj..", "......"];
const backdrop = ["tttttt", "tttttt", "uuuuuu", "uuuuuu"];
const grid = (rows: string[]) => ({ width: rows[0]?.length ?? 0, height: rows.length, rows });

describe("artwork_compose", () => {
  test("gives the composed rows of the chain's rule", () => {
    const r = composeLayers(grid(sprite), grid(backdrop), 19);
    if (!r.ok) throw new Error(r.problem);
    const out = invokeTool(artworkComposeTool, { sprite_rows: sprite, backdrop_rows: backdrop, colors: 19 });
    expect(out).toMatchObject({ kind: "OK", output: { rows: r.grid.rows, problem: null, outline: r.outline } });
  });

  test("layers of different sizes are not composed and say why", () => {
    const out = invokeTool(artworkComposeTool, {
      sprite_rows: sprite,
      backdrop_rows: backdrop.slice(0, 3),
      colors: 19,
    });
    expect(out).toMatchObject({ kind: "OK", output: { rows: null, problem: expect.stringContaining("尺寸") } });
  });

  test("a backdrop with empty cells is refused by the input check", () => {
    const holed = ["tttttt", "tt..tt", "uuuuuu", "uuuuuu"];
    expect(invokeTool(artworkComposeTool, { sprite_rows: sprite, backdrop_rows: holed, colors: 19 }).kind).not.toBe(
      "OK",
    );
  });
});
