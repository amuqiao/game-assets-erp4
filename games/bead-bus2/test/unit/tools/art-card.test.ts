// 工具「抽卡预览」（B2-0017 §1、§4、§7）：给出的写故事请求与（给了故事时的）提示词与链路实际提交的逐字相同；参数按
// 链路的格式校验。

import { invokeTool } from "@erp4/sdk";
import { encodePng } from "@erp4/sdk/png";
import { describe, expect, test } from "vitest";
import { spriteOpenai } from "../../../src/server/art/chains/pixel-openai/sprite-openai.ts";
import { artCardTool } from "../../../src/server/tools/art-card.ts";
import { outlinedSpriteGrid, renderFakeAi } from "../chains/pixel-openai/render.ts";
import { evidence, runOrchestrated, succeeded } from "../support/jobs.ts";
import { PIXEL_STORY, storyOk } from "../support/plans.ts";

const drawn = () =>
  encodePng(
    renderFakeAi(outlinedSpriteGrid(38, 52), { jitter: 0.15, blur: 1, shift: 4, noise: 2, seed: 1n, scale: 14 }).image,
  );

const card = (input: Record<string, unknown>) => {
  const r = invokeTool(artCardTool, input);
  if (r.kind !== "OK") throw new Error(JSON.stringify(r));
  return r.output as {
    candidates: { seed: string; card: string; colors: number; story_request: unknown; prompt: string | null }[];
  };
};

describe("art_card", () => {
  test("gives word for word the story request and, given the story, the prompt the chain submits", async () => {
    const params = { candidates: 1, card: { subject: "cat" } };
    const { submitted } = await runOrchestrated(
      spriteOpenai,
      { ...params, count: 1, seed: 7 },
      { evidence: [evidence("ev-1", drawn())], children: { story_1: storyOk(), candidate_1: succeeded("1") } },
    );
    const [plain] = card({ chain: "sprite_openai", seed: 7, params }).candidates;
    expect(plain?.story_request).toEqual(submitted[0]?.params);
    expect(plain?.prompt).toBeNull();
    expect(plain?.card).toMatch(/^subject=cat;/);
    const [told] = card({ chain: "sprite_openai", seed: 7, params: { ...params, stories: [PIXEL_STORY] } }).candidates;
    expect(told?.prompt).toBe(submitted[1]?.params.prompt);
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
    expect(
      invokeTool(artCardTool, { chain: "backdrop_openai", seed: 1, params: { pools: { subject: ["nope"] } } }).kind,
    ).not.toBe("OK");
    expect(invokeTool(artCardTool, { chain: "backdrop_openai", seed: 1, params: { seed: 2 } }).kind).not.toBe("OK");
  });
});
