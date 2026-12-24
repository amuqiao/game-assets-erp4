// 工具「抽卡预览」（B2-0017 §1、§4、§7）：给出的美术设计请求与（给了设计时的）提示词与链路实际提交的逐字相同；参数按
// 链路的格式校验。

import { invokeTool } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { backdropOpenai } from "../../../src/server/art/chains/pixel-openai/backdrop.ts";
import { artPixelOpenai } from "../../../src/server/art/chains/pixel-openai/pixel-art.ts";
import { spriteOpenai } from "../../../src/server/art/chains/pixel-openai/sprite-openai.ts";
import { artCardTool } from "../../../src/server/tools/art-card.ts";
import { failed, settleOrchestrated } from "../support/jobs.ts";
import { designOk, PIXEL_DESIGN } from "../support/plans.ts";

// 只比对提交的请求：图片子 Job 失败，Job 在还原之前结束（`submitted` 照常返回），不必跑图片还原与评估。
const ask = (job: Parameters<typeof settleOrchestrated>[0], seed: number, params: Record<string, unknown>) =>
  settleOrchestrated(
    job,
    { ...params, seed },
    { evidence: [], children: { design: designOk(), image: failed("PROVIDER_ERROR") } },
  );

const card = (input: Record<string, unknown>) => {
  const r = invokeTool(artCardTool, input);
  if (r.kind !== "OK") throw new Error(JSON.stringify(r));
  return r.output as {
    data_version: string;
    card: string;
    colors: number;
    design_request: unknown;
    prompt: string | null;
  };
};

describe("art_card", () => {
  test("gives word for word the design request and, given the design, the prompt the chain submits", async () => {
    const params = { card: { subject: "fox" } };
    const { submitted } = await ask(spriteOpenai, 7, params);
    const plain = card({ chain: "sprite_openai", seed: 7, params });
    expect(plain.design_request).toEqual(submitted[0]?.params);
    expect(plain.prompt).toBeNull();
    expect(plain.card).toMatch(/^subject=fox;/);
    const told = card({ chain: "sprite_openai", seed: 7, params: { design: PIXEL_DESIGN } });
    expect(told.design_request).toBeNull();
    expect(told.card).toBeNull();
    expect(told.prompt).toBe(submitted[1]?.params.prompt);
  });

  test.each([
    ["art_pixel_openai", artPixelOpenai],
    ["backdrop_openai", backdropOpenai],
  ] as const)("the prompt matches the submission of %s too", async (chain, job) => {
    const { submitted } = await ask(job, 9, { design: PIXEL_DESIGN });
    const told = card({ chain, seed: 9, params: { design: PIXEL_DESIGN } });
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

  test("complete designs cannot silently discard card constraints or pool selections", () => {
    for (const overrides of [{ card: { subject: "fox" } }, { pools: { framing: ["framing-half"] } }]) {
      expect(
        invokeTool(artCardTool, { chain: "art_pixel_openai", seed: 7, params: { design: PIXEL_DESIGN, ...overrides } })
          .kind,
      ).toBe("INPUT_INVALID");
    }
  });

  test("an unusable given design fails loudly instead of previewing a prompt", () => {
    expect(() =>
      card({ chain: "art_pixel_openai", seed: 1, params: { design: { ...PIXEL_DESIGN, subject: "猫" } } }),
    ).toThrow();
  });
});
