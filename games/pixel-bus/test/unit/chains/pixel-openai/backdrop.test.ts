// 背景链路「OpenAI 背景」（B2-0017 §3）：harness + 假供应商。一个种子一张：一个美术设计子 Job 与一个可选的 `images.generate`
// 子 Job（不透明、无角色、填设计背景的提示词）、步骤 draw / prompt / restore、合格的落成背景件（属性过产品校验、原件过 validate_content、报告合法）、
// 不合格即 PIXEL_BUS_ASSET_NOT_ADMITTED。合格落件、重放与同输入同输出在 integration `pixel-openai-full-size`。
import { encodePng } from "@erp4/sdk/png";
import { describe, expect, test } from "vitest";
import { backdropOpenai } from "../../../../src/server/art/chains/pixel-openai/backdrop.ts";
import { evidence, failed, runOrchestrated, settleOrchestrated, succeeded } from "../../support/jobs.ts";
import { BACKDROP_DESIGN, conceptOk, designOk, PIXEL_DESIGN } from "../../support/plans.ts";
import { pixelArtGrid, renderFakeAi } from "./render.ts";

/** 小图（格宽 5 像素）：只用来验证被拒的「太乱」；合格背景落件、重放与同输入同输出要整图（格宽 10 像素），放在 integration `pixel-openai-full-size`。 */
const AI_LIKE = { scale: 5, jitter: 0.15, blur: 1, shift: 6, noise: 4, seed: 5n } as const;
const noisy = () => encodePng(renderFakeAi(pixelArtGrid(38, 52, 21n), AI_LIKE).image);

type Children = NonNullable<NonNullable<Parameters<typeof runOrchestrated>[2]>["children"]>;
const run = (children: Children, evidences: ReturnType<typeof evidence>[], params: Record<string, unknown> = {}) =>
  runOrchestrated(
    backdropOpenai,
    {
      seed: 7,
      ...(params.design || params.evidence || params.creative_card ? {} : { brief: { subject: "fox" } }),
      ...params,
    },
    { evidence: evidences, children: { concept: conceptOk(), design: designOk(BACKDROP_DESIGN), ...children } },
  );

/** 只看提交的请求：图片子 Job 失败，Job 在还原之前结束。 */
const askOnly = () =>
  settleOrchestrated(
    backdropOpenai,
    { seed: 7, brief: { subject: "fox" } },
    {
      evidence: [],
      children: { concept: conceptOk(), design: designOk(BACKDROP_DESIGN), image: failed("PROVIDER_ERROR") },
    },
  );

describe("backdrop_openai", () => {
  test("one design child then one opaque image child asked with the background only", async () => {
    const { submitted, error } = await askOnly();
    expect(error).toMatchObject({ code: "PIXEL_BUS_NO_CANDIDATE" });
    expect(submitted.map((c) => [c.callKey, c.type, c.required])).toEqual([
      ["concept", "texts.generate", false],
      ["design", "texts.generate", false],
      ["image", "images.generate", false],
    ]);
    const p = submitted.find((c) => c.callKey === "image")?.params as { prompt: string; background: string };
    expect(p.background).toBe("opaque");
    expect(p.prompt).toMatch(/no characters/);
    expect(p.prompt).toContain(BACKDROP_DESIGN.background);
    expect(p.prompt).not.toContain(PIXEL_DESIGN.subject);
  });

  test("a busy picture is PIXEL_BUS_ASSET_NOT_ADMITTED naming the reading", async () => {
    await expect(run({ image: succeeded("1") }, [evidence("ev-1", noisy())])).rejects.toMatchObject({
      code: "PIXEL_BUS_ASSET_NOT_ADMITTED",
      detail: expect.stringContaining("hard_edges"),
    });
  });

  test("an unreadable image is not admitted; a failed purchase is NO_CANDIDATE, unknown spending IMAGE_PURCHASE_HALTED", async () => {
    await expect(run({ image: succeeded("1") }, [evidence("ev-1", new Uint8Array([1, 2, 3]))])).rejects.toMatchObject({
      code: "PIXEL_BUS_ASSET_NOT_ADMITTED",
      detail: expect.stringContaining("图片无法读取"),
    });
    await expect(run({ image: failed("PROVIDER_ERROR") }, [])).rejects.toMatchObject({
      code: "PIXEL_BUS_NO_CANDIDATE",
    });
    await expect(run({ image: failed("COST_UNKNOWN") }, [])).rejects.toMatchObject({ code: "IMAGE_PURCHASE_HALTED" });
  });

  test("a failed design is WRITE_FAILED and an unusable one WRITE_INVALID, before anything is bought", async () => {
    await expect(run({ design: failed("TEXT_PROVIDER_UNAVAILABLE") }, [])).rejects.toMatchObject({
      code: "PIXEL_BUS_WRITE_FAILED",
    });
    await expect(run({ design: designOk({ title: "x" }) }, [])).rejects.toMatchObject({
      code: "PIXEL_BUS_WRITE_INVALID",
    });
  });
});
