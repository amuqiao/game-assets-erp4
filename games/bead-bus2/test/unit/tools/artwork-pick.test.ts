// 工具「挑选画作」（B2-0016 §4）：与链路调用的选择器一致；未登记的规则在入参校验就拒掉。
import { invokeTool } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { pickArtworks } from "../../../src/server/art/pick-craft.ts";
import { artworkPickTool } from "../../../src/server/tools/artwork-pick.ts";

const candidates = [
  { rows: ["ab", "ba"], admitted: true, loss: 0.3, fidelity: null },
  { rows: ["ab", "ba"], admitted: true, loss: 0.1, fidelity: null },
  { rows: ["aa", "bb"], admitted: false, loss: 0, fidelity: null },
  { rows: ["bb", "aa"], admitted: true, loss: 0.2, fidelity: 0.9 },
];

describe("artwork_pick", () => {
  test("gives the selector's picks", () => {
    const r = pickArtworks("profile", candidates, 2);
    expect(invokeTool(artworkPickTool, { candidates, count: 2, pick_craft: "profile" })).toEqual({
      kind: "OK",
      output: { rule: r.rule, picked: [...r.picked], duplicate_of: [...r.duplicateOf] },
    });
  });

  test("an unknown rule is rejected before the selector runs", () => {
    expect(invokeTool(artworkPickTool, { candidates, count: 2, pick_craft: "best" }).kind).toBe("INPUT_INVALID");
  });
});
