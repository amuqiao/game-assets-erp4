// 免费预览只能展示尚未策划的原料和请求，完整美术设计才能预览最终生图提示词。
import { invokeTool } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { backdropOpenai } from "../../../src/server/art/chains/pixel-openai/backdrop.ts";
import { artPixelOpenai } from "../../../src/server/art/chains/pixel-openai/pixel-art.ts";
import { spriteOpenai } from "../../../src/server/art/chains/pixel-openai/sprite-openai.ts";
import type { Ingredients } from "../../../src/server/card/draw.ts";
import { artCardTool } from "../../../src/server/tools/art-card.ts";
import { failed, settleOrchestrated } from "../support/jobs.ts";
import { conceptOk, designOk, PIXEL_DESIGN } from "../support/plans.ts";

const ask = (job: Parameters<typeof settleOrchestrated>[0], seed: number, params: Record<string, unknown>) =>
  settleOrchestrated(
    job,
    { ...params, seed },
    {
      children: { concept: conceptOk(), design: designOk(), image: failed("PROVIDER_ERROR") },
    },
  );

const preview = (input: Record<string, unknown>) => {
  const r = invokeTool(artCardTool, input);
  if (r.kind !== "OK") throw new Error(JSON.stringify(r));
  return r.output as {
    data_version: string;
    ingredients: Ingredients | null;
    colors: number;
    recipe: string;
    concept_request: unknown;
    prompt: string | null;
  };
};

describe("art_card", () => {
  test("previews exactly the concept request submitted by production without inventing a design", async () => {
    const params = { brief: { subject: "fox" } };
    const { submitted } = await ask(spriteOpenai, 7, params);
    const plain = preview({ chain: "sprite_openai", seed: 7, params });
    expect(plain.concept_request).toEqual(submitted[0]?.params);
    expect(plain.prompt).toBeNull();
    expect(plain.ingredients).toMatchObject({ subject: "fox", seed: 7 });
  });

  test.each([
    ["art_pixel_openai", artPixelOpenai],
    ["sprite_openai", spriteOpenai],
    ["backdrop_openai", backdropOpenai],
  ] as const)("given a design, %s previews exactly the purchased image prompt", async (chain, job) => {
    const params = { design: PIXEL_DESIGN };
    const { submitted } = await ask(job, 9, params);
    const told = preview({ chain, seed: 9, params });
    expect(told.concept_request).toBeNull();
    expect(told.ingredients).toBeNull();
    expect(told.prompt).toBe(submitted[0]?.params.prompt);
  });

  test("the same seed and brief reproduce the same ingredients across illustration sizes", () => {
    const input = { chain: "art_pixel_openai", seed: 11, params: {} };
    const a = preview(input);
    expect(preview(input)).toEqual(a);
    expect(preview({ ...input, seed: 12 }).ingredients).not.toEqual(a.ingredients);
    expect(preview({ ...input, params: { size: "s17x18" } }).ingredients).toEqual(a.ingredients);
    expect(a.ingredients?.origins.length).toBeGreaterThan(0);
    expect(a.prompt).toBeNull();
  });

  test("inventory references, evidence and unknown input cannot be resolved by the free synchronous tool", () => {
    for (const params of [
      { unknown_field: 2 },
      { seed: 2 },
      { evidence: "ev-1" },
      { creative_card: "11111111-1111-4111-8111-111111111111" },
    ])
      expect(invokeTool(artCardTool, { chain: "backdrop_openai", seed: 1, params }).kind).toBe("INPUT_INVALID");
  });

  test("complete designs and creative briefs cannot both define the picture", () => {
    expect(
      invokeTool(artCardTool, {
        chain: "art_pixel_openai",
        seed: 7,
        params: { design: PIXEL_DESIGN, brief: { subject: "fox" } },
      }).kind,
    ).toBe("INPUT_INVALID");
  });

  test("an unusable given design fails loudly instead of previewing a prompt", () => {
    expect(() =>
      preview({
        chain: "art_pixel_openai",
        seed: 1,
        params: {
          design: { ...PIXEL_DESIGN, subject: "猫" },
        },
      }),
    ).toThrow();
  });
});
