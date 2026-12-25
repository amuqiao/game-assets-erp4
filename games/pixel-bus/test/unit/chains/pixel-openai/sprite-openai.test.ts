// 角色层链路「OpenAI 角色」（B2-0017 §4）：harness + 假供应商。一个种子一张：一个美术设计子 Job 与一个可选的透明底
// `images.generate` 子 Job（设计的主体进提示词，背景不进）、按画面网格还原成画面大小的透明层、合格的落成角色件（属性过产品校验、原件过 validate_content、
// 报告合法）、没有描边的不合格、同输入同输出。格距量法另测。
import { reportProblems } from "@erp4/sdk";
import { encodePng } from "@erp4/sdk/png";
import { attributeIssuesOf } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { sprite } from "../../../../module.ts";
import { cellPeriod } from "../../../../src/server/art/chains/pixel-openai/pixel.ts";
import { OPENAI_SPRITE_ASSET, spriteOpenai } from "../../../../src/server/art/chains/pixel-openai/sprite-openai.ts";
import { evidence, failed, runOrchestrated, settleOrchestrated, succeeded } from "../../support/jobs.ts";
import { conceptOk, designOk, PIXEL_CONCEPT, PIXEL_DESIGN } from "../../support/plans.ts";
import { outlinedSpriteGrid, renderFakeAi } from "./render.ts";

const AI_LIKE = { jitter: 0.15, blur: 1, shift: 4, noise: 2, seed: 1n } as const;
/** 小图（格宽 6 像素，228×312）：落件用例的整条链路约 0.3 s；默认的整图（格宽 20 像素）放在 integration `pixel-openai-full-size`。 */
const drawn = (grid = outlinedSpriteGrid(38, 52), scale = 6) =>
  encodePng(renderFakeAi(grid, { ...AI_LIKE, scale }).image);
/** 同一个小人，黑色全换成红：没有描边、也没有眼睛。 */
const unlined = () => {
  const g = outlinedSpriteGrid(38, 52);
  return drawn({ ...g, rows: g.rows.map((r) => r.replaceAll("a", "j")) });
};

type Children = NonNullable<NonNullable<Parameters<typeof runOrchestrated>[2]>["children"]>;
const run = (children: Children, evidences: ReturnType<typeof evidence>[], params: Record<string, unknown> = {}) =>
  runOrchestrated(
    spriteOpenai,
    {
      seed: 7,
      ...(params.design || params.evidence || params.creative_card ? {} : { brief: { subject: "fox" } }),
      ...params,
    },
    { evidence: evidences, children: { concept: conceptOk(), design: designOk(), ...children } },
  );

/** 边能量的合成剖面：每隔 `period`（取整数）一个尖峰，模拟格线处的颜色突变。 */
const impulses = (length: number, period: number) => {
  const profile = new Float64Array(length);
  for (let at = period; at < length; at += period) profile[Math.round(at)] = 1;
  return profile;
};

describe("cell period", () => {
  test("the period is shared by both axes: the lag of the edge peaks, at any scale", () => {
    for (const period of [6, 14, 20, 24]) {
      // 两轴长度不同（高比宽长），格距相同：周期取两轴共同的最小滞后峰，不被倍频带走。
      const found = cellPeriod(impulses(Math.round(period * 24), period), impulses(Math.round(period * 40), period));
      expect(Math.abs((found ?? 0) - period)).toBeLessThanOrEqual(0.6);
    }
  });

  test("no edges, no period", () => {
    expect(cellPeriod(new Float64Array(200), new Float64Array(300))).toBeNull();
  });
});

/** 只看提交的请求：图片子 Job 失败，Job 在还原之前结束。 */
const askOnly = (params: Record<string, unknown> = {}) =>
  settleOrchestrated(
    spriteOpenai,
    {
      seed: 7,
      ...(params.design || params.evidence || params.creative_card ? {} : { brief: { subject: "fox" } }),
      ...params,
    },
    { evidence: [], children: { concept: conceptOk(), design: designOk(), image: failed("PROVIDER_ERROR") } },
  );

describe("sprite_openai", () => {
  test("a design child, then one optional transparent image child asked with the design's subject only", async () => {
    const { submitted, error } = await askOnly({ brief: { subject: "fox" } });
    expect(error).toMatchObject({ code: "PIXEL_BUS_NO_CANDIDATE" });
    expect(submitted.map((c) => [c.callKey, c.type, c.required])).toEqual([
      ["concept", "texts.generate", false],
      ["design", "texts.generate", false],
      ["image", "images.generate", false],
    ]);
    const designCall = submitted.find((c) => c.callKey === "design");
    if (!designCall) throw Error("Art direction call is required");
    const messages = designCall.params.messages as { content: string }[];
    expect(messages.map((m) => m.content).join("\n")).toContain('"subject":"fox"');
    expect(submitted.find((c) => c.callKey === "image")?.params).toMatchObject({
      background: "transparent",
      prompt: expect.stringMatching(/surfing on a slice of pizza[\s\S]*logical grid of 38 columns by 57 rows/),
    });
    expect(
      (submitted.find((c) => c.callKey === "image")?.params as { prompt: string } | undefined)?.prompt,
    ).not.toContain(PIXEL_DESIGN.background);
  });

  test("the sprite lands with the design title and card", async () => {
    const { output, steps } = await run({ image: succeeded("1") }, [evidence("ev-1", drawn())], {
      brief: { subject: "fox" },
    });
    expect(steps).toEqual(["draw", "prompt", "restore"]);
    const item = output.items[0];
    expect(item?.attributes).toMatchObject({
      title: PIXEL_DESIGN.title,
      size: "s38x52",
      card: PIXEL_CONCEPT.summary_zh,
      chain: OPENAI_SPRITE_ASSET.key,
      chain_version: OPENAI_SPRITE_ASSET.version,
      sprite_hit: true,
    });
    // 批量按偏好排名读的属性：落件时必须有（sprite_loss、fidelity）。
    expect(typeof item?.attributes.sprite_loss).toBe("number");
    expect(typeof item?.attributes.fidelity).toBe("number");
    // 单张不挑选：没有挑选工艺的属性。
    expect(item?.attributes).not.toHaveProperty("pick_craft");
    expect(item?.attributes).not.toHaveProperty("pick_craft_version");
    expect(attributeIssuesOf(sprite, item?.attributes ?? {})).toEqual([]);
    expect(sprite.validate_content?.(item?.content.bytes ?? new Uint8Array(), item?.attributes ?? {})).toEqual([]);
    expect(reportProblems(item?.report?.bytes ?? new Uint8Array())).toEqual([]);
  });

  test("a sprite without a dark outline is PIXEL_BUS_ASSET_NOT_ADMITTED naming the reading", async () => {
    await expect(run({ image: succeeded("1") }, [evidence("ev-1", unlined())])).rejects.toMatchObject({
      code: "PIXEL_BUS_ASSET_NOT_ADMITTED",
      detail: expect.stringContaining("outline"),
    });
  });

  test("same evidence and seed, same sprite", async () => {
    const once = () => run({ image: succeeded("1") }, [evidence("ev-1", drawn())]);
    const [a, b] = [await once(), await once()];
    expect(Buffer.from(a.output.items[0]?.content.bytes ?? [])).toEqual(
      Buffer.from(b.output.items[0]?.content.bytes ?? []),
    );
  });

  test("a failed design is WRITE_FAILED and an unusable one WRITE_INVALID, before anything is bought", async () => {
    await expect(run({ design: failed("TEXT_PROVIDER_UNAVAILABLE") }, [])).rejects.toMatchObject({
      code: "PIXEL_BUS_WRITE_FAILED",
    });
    await expect(run({ design: designOk({ ...PIXEL_DESIGN, subject: "猫" }) }, [])).rejects.toMatchObject({
      code: "PIXEL_BUS_WRITE_INVALID",
      detail: expect.stringContaining("subject"),
    });
  });

  test("a failed purchase is NO_CANDIDATE; unknown spending is IMAGE_PURCHASE_HALTED", async () => {
    await expect(run({ image: failed("PROVIDER_ERROR") }, [])).rejects.toMatchObject({
      code: "PIXEL_BUS_NO_CANDIDATE",
    });
    await expect(run({ image: failed("COST_UNKNOWN") }, [])).rejects.toMatchObject({ code: "IMAGE_PURCHASE_HALTED" });
  });

  test("an unreadable image is PIXEL_BUS_ASSET_NOT_ADMITTED", async () => {
    await expect(run({ image: succeeded("1") }, [evidence("ev-1", new Uint8Array([1, 2, 3]))])).rejects.toMatchObject({
      code: "PIXEL_BUS_ASSET_NOT_ADMITTED",
      detail: expect.stringContaining("图片无法读取"),
    });
  });

  test("a hand-written design skips the text model; replay buys nothing and lands the same sprite", async () => {
    const design = { ...PIXEL_DESIGN, title: "小猫" };
    const bought = await run({ image: succeeded("1") }, [evidence("ev-1", drawn())], { design });
    expect(bought.submitted.map((c) => c.callKey)).toEqual(["image"]);
    const replay = await run({}, [evidence("ev-1", drawn())], { design, evidence: "ev-1" });
    expect(replay.submitted).toEqual([]);
    expect(Buffer.from(replay.output.items[0]?.content.bytes ?? [])).toEqual(
      Buffer.from(bought.output.items[0]?.content.bytes ?? []),
    );
  });
});
