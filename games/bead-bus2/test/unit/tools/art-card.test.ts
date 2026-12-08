// 工具「抽卡预览」（B2-0017 §1、§4）：给出的提示词与链路实际提交给生图子任务的逐字相同；参数按链路的格式校验。

import { invokeTool } from "@erp4/sdk";
import { encodePng } from "@erp4/sdk/png";
import { describe, expect, test } from "vitest";
import { spriteOpenai } from "../../../src/server/art/chains/pixel-openai/sprite-openai.ts";
import { artCardTool } from "../../../src/server/tools/art-card.ts";
import { outlinedSpriteGrid, renderFakeAi } from "../chains/pixel-openai/render.ts";
import { evidence, runOrchestrated, succeeded } from "../support/jobs.ts";

const drawn = () =>
  encodePng(
    renderFakeAi(outlinedSpriteGrid(38, 52), { jitter: 0.15, blur: 1, shift: 4, noise: 2, seed: 1n, scale: 14 }).image,
  );

const card = (input: Record<string, unknown>) => {
  const r = invokeTool(artCardTool, input);
  if (r.kind !== "OK") throw new Error(JSON.stringify(r));
  return r.output as { candidates: { seed: string; prompt: string; background: string; card: { framing: string } }[] };
};

describe("art_card", () => {
  test("gives word for word the prompt the chain submits for the same seed and params", async () => {
    const params = { candidates: 1, framing: "half", subject_en: "a happy cat" };
    const { submitted } = await runOrchestrated(
      spriteOpenai,
      { ...params, count: 1, seed: 7 },
      { evidence: [evidence("ev-1", drawn())], children: { candidate_1: succeeded("1") } },
    );
    const [preview] = card({ chain: "sprite_openai", seed: 7, params }).candidates;
    expect(preview?.prompt).toBe(submitted[0]?.params.prompt);
    expect(preview?.background).toBe(submitted[0]?.params.background);
    expect(preview?.card.framing).toBe("half");
  });

  test("one card per candidate, same seed same cards", () => {
    const input = { chain: "art_pixel_openai", seed: 11, params: { candidates: 3 } };
    const a = card(input);
    expect(a.candidates).toHaveLength(3);
    expect(new Set(a.candidates.map((c) => c.seed)).size).toBe(3);
    expect(card(input)).toEqual(a);
  });

  test("params outside the chain's own schema, or seed and evidence in params, are refused", () => {
    expect(invokeTool(artCardTool, { chain: "backdrop_openai", seed: 1, params: { candidates: 99 } }).kind).not.toBe(
      "OK",
    );
    expect(invokeTool(artCardTool, { chain: "backdrop_openai", seed: 1, params: { framing: "half" } }).kind).not.toBe(
      "OK",
    );
    expect(invokeTool(artCardTool, { chain: "backdrop_openai", seed: 1, params: { seed: 2 } }).kind).not.toBe("OK");
  });
});
