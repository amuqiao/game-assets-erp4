// 背景链路「OpenAI 背景」（B2-0017 §3）：harness + 假供应商。一个种子一张：一个写故事子 Job 与一个可选的 `images.generate`
// 子 Job（不透明、无角色、填故事背景的提示词）、步骤 draw / prompt / restore、合格的落成背景件（属性过产品校验、原件过 validate_content、报告合法）、
// 不合格即 BEAD_BUS2_ASSET_NOT_ADMITTED、同输入同输出。
import { reportProblems } from "@erp4/sdk";
import { encodePng } from "@erp4/sdk/png";
import { attributeIssuesOf } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { backdrop } from "../../../../module.ts";
import { backdropOpenai, OPENAI_BACKDROP } from "../../../../src/server/art/chains/pixel-openai/backdrop.ts";
import { CARDS } from "../../../../src/server/card/index.ts";
import { evidence, failed, runOrchestrated, succeeded } from "../../support/jobs.ts";
import { PIXEL_STORY, storyOk } from "../../support/plans.ts";
import { calmBackdropGrid, pixelArtGrid, renderFakeAi } from "./render.ts";

const AI_LIKE = { scale: 10, jitter: 0.15, blur: 1, shift: 6, noise: 4, seed: 5n } as const;
const calm = () => encodePng(renderFakeAi(calmBackdropGrid(), AI_LIKE).image);
const noisy = () => encodePng(renderFakeAi(pixelArtGrid(38, 52, 21n), AI_LIKE).image);

type Children = NonNullable<NonNullable<Parameters<typeof runOrchestrated>[2]>["children"]>;
const run = (children: Children, evidences: ReturnType<typeof evidence>[], params: Record<string, unknown> = {}) =>
  runOrchestrated(
    backdropOpenai,
    { seed: 7, ...params },
    { evidence: evidences, children: { story: storyOk(), ...children } },
  );

const SLOW = { timeout: 60_000 };

describe("backdrop_openai", SLOW, () => {
  test("one story child then one opaque image child; a passing backdrop lands as one backdrop item", async () => {
    const { output, submitted, steps } = await run({ image: succeeded("1") }, [evidence("ev-1", calm())]);
    expect(submitted.map((c) => [c.callKey, c.type, c.required])).toEqual([
      ["story", "texts.generate", false],
      ["image", "images.generate", false],
    ]);
    const p = submitted[1]?.params as { prompt: string; background: string };
    expect(p.background).toBe("opaque");
    expect(p.prompt).toMatch(/no characters/);
    expect(p.prompt).toContain(PIXEL_STORY.background);
    expect(p.prompt).not.toContain(PIXEL_STORY.subject);
    expect(steps).toEqual(["draw", "prompt", "restore"]);
    expect(output.items).toHaveLength(1);
    const item = output.items[0];
    expect(item?.attributes).toMatchObject({
      chain: OPENAI_BACKDROP.key,
      chain_version: OPENAI_BACKDROP.version,
      backdrop_hit: true,
      vocab_version: CARDS.version,
      title: PIXEL_STORY.title,
      card: expect.stringMatching(/^subject=.+;/),
    });
    // 批量按偏好排名读的属性：落件时必须有（backdrop_loss、fidelity）。
    expect(typeof item?.attributes.backdrop_loss).toBe("number");
    expect(typeof item?.attributes.fidelity).toBe("number");
    // 单张不挑选：没有挑选工艺的属性。
    expect(item?.attributes).not.toHaveProperty("pick_craft");
    expect(item?.attributes).not.toHaveProperty("pick_craft_version");
    expect(attributeIssuesOf(backdrop, item?.attributes ?? {})).toEqual([]);
    expect(backdrop.validate_content?.(item?.content.bytes ?? new Uint8Array(), item?.attributes ?? {})).toEqual([]);
    expect(reportProblems(item?.report?.bytes ?? new Uint8Array())).toEqual([]);
  });

  test("a busy picture is BEAD_BUS2_ASSET_NOT_ADMITTED naming the reading", async () => {
    await expect(run({ image: succeeded("1") }, [evidence("ev-1", noisy())])).rejects.toMatchObject({
      code: "BEAD_BUS2_ASSET_NOT_ADMITTED",
      detail: expect.stringContaining("hard_edges"),
    });
  });

  test("an unreadable image is not admitted; a failed purchase is NO_CANDIDATE, unknown spending IMAGE_PURCHASE_HALTED", async () => {
    await expect(run({ image: succeeded("1") }, [evidence("ev-1", new Uint8Array([1, 2, 3]))])).rejects.toMatchObject({
      code: "BEAD_BUS2_ASSET_NOT_ADMITTED",
      detail: expect.stringContaining("图片无法读取"),
    });
    await expect(run({ image: failed("PROVIDER_ERROR") }, [])).rejects.toMatchObject({
      code: "BEAD_BUS2_NO_CANDIDATE",
    });
    await expect(run({ image: failed("COST_UNKNOWN") }, [])).rejects.toMatchObject({ code: "IMAGE_PURCHASE_HALTED" });
  });

  test("a failed story is WRITE_FAILED and an unusable one WRITE_INVALID, before anything is bought", async () => {
    await expect(run({ story: failed("TEXT_PROVIDER_UNAVAILABLE") }, [])).rejects.toMatchObject({
      code: "BEAD_BUS2_WRITE_FAILED",
    });
    await expect(run({ story: storyOk({ title: "x" }) }, [])).rejects.toMatchObject({
      code: "BEAD_BUS2_WRITE_INVALID",
    });
  });

  test("a hand-written story skips the text model; replay buys nothing and lands the same backdrop", async () => {
    const bought = await run({ image: succeeded("1") }, [evidence("ev-1", calm())], { story: PIXEL_STORY });
    expect(bought.submitted.map((c) => c.callKey)).toEqual(["image"]);
    const replay = await run({}, [evidence("ev-1", calm())], { story: PIXEL_STORY, evidence: "ev-1" });
    expect(replay.submitted).toEqual([]);
    expect(Buffer.from(replay.output.items[0]?.content.bytes ?? [])).toEqual(
      Buffer.from(bought.output.items[0]?.content.bytes ?? []),
    );
  });

  test("same evidence and seed, same backdrop", async () => {
    const once = () => run({ image: succeeded("1") }, [evidence("ev-1", calm())]);
    const [a, b] = [await once(), await once()];
    expect(Buffer.from(a.output.items[0]?.content.bytes ?? [])).toEqual(
      Buffer.from(b.output.items[0]?.content.bytes ?? []),
    );
  });
});
