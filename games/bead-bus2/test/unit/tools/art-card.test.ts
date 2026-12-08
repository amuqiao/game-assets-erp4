// 工具「抽卡预览」（B2-0017 §1、§4、§7）：给出的写故事请求与（给了故事时的）提示词与链路实际提交的逐字相同；参数按
// 链路的格式校验。

import { invokeTool } from "@erp4/sdk";
import { encodePng } from "@erp4/sdk/png";
import { describe, expect, test } from "vitest";
import { backdropOpenai } from "../../../src/server/art/chains/pixel-openai/backdrop.ts";
import { artPixelOpenai } from "../../../src/server/art/chains/pixel-openai/pixel-art.ts";
import { spriteOpenai } from "../../../src/server/art/chains/pixel-openai/sprite-openai.ts";
import { artCardTool } from "../../../src/server/tools/art-card.ts";
import { calmBackdropGrid, outlinedSpriteGrid, pixelArtGrid, renderFakeAi } from "../chains/pixel-openai/render.ts";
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
    data_version: string;
    card: string;
    colors: number;
    story_request: unknown;
    prompt: string | null;
  };
};

describe("art_card", () => {
  test("gives word for word the story request and, given the story, the prompt the chain submits", async () => {
    const params = { card: { subject: "cat" } };
    const { submitted } = await runOrchestrated(
      spriteOpenai,
      { ...params, seed: 7 },
      { evidence: [evidence("ev-1", drawn())], children: { story: storyOk(), image: succeeded("1") } },
    );
    const plain = card({ chain: "sprite_openai", seed: 7, params });
    expect(plain.story_request).toEqual(submitted[0]?.params);
    expect(plain.prompt).toBeNull();
    expect(plain.card).toMatch(/^subject=cat;/);
    const told = card({ chain: "sprite_openai", seed: 7, params: { ...params, story: PIXEL_STORY } });
    expect(told.prompt).toBe(submitted[1]?.params.prompt);
  });

  const fake = { scale: 10, jitter: 0.15, blur: 1, shift: 6, noise: 4, seed: 5n } as const;
  test.each([
    ["art_pixel_openai", artPixelOpenai, () => pixelArtGrid(38, 52, 21n)],
    ["backdrop_openai", backdropOpenai, () => calmBackdropGrid()],
  ] as const)("the prompt matches the submission of %s too", async (chain, job, grid) => {
    const { submitted } = await runOrchestrated(
      job,
      { seed: 9, story: PIXEL_STORY },
      {
        evidence: [evidence("ev-1", encodePng(renderFakeAi(grid(), fake).image))],
        children: { image: succeeded("1") },
      },
    );
    const told = card({ chain, seed: 9, params: { story: PIXEL_STORY } });
    expect(told.prompt).toBe(submitted[0]?.params.prompt);
  });

  test("one card per seed: same seed same card, another seed another one", () => {
    const input = { chain: "art_pixel_openai", seed: 11, params: {} };
    const a = card(input);
    expect(card(input)).toEqual(a);
    expect(card({ ...input, seed: 12 }).card).not.toBe(a.card);
    expect(a).not.toHaveProperty("candidates");
  });

  test("params outside the chain's own schema, or seed and evidence in params, are refused", () => {
    expect(invokeTool(artCardTool, { chain: "backdrop_openai", seed: 1, params: { candidates: 2 } }).kind).not.toBe(
      "OK",
    );
    expect(
      invokeTool(artCardTool, { chain: "backdrop_openai", seed: 1, params: { pools: { subject: ["nope"] } } }).kind,
    ).not.toBe("OK");
    expect(invokeTool(artCardTool, { chain: "backdrop_openai", seed: 1, params: { seed: 2 } }).kind).not.toBe("OK");
    expect(invokeTool(artCardTool, { chain: "backdrop_openai", seed: 1, params: { evidence: "ev-1" } }).kind).not.toBe(
      "OK",
    );
  });

  test("an unusable given story fails loudly instead of previewing a prompt", () => {
    expect(() =>
      card({ chain: "art_pixel_openai", seed: 1, params: { story: { ...PIXEL_STORY, subject: "猫" } } }),
    ).toThrow();
  });
});
