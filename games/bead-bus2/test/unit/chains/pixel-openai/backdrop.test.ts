// 背景链路「OpenAI 背景」（B2-0017 §3）：harness + 假供应商。每张候选一个写故事子 Job 与一个可选的 `images.generate`
// 子 Job（不透明、无角色、填故事背景的提示词）、步骤 draw / prompt / restore、合格的落成背景件（属性过产品校验、原件过 validate_content、报告合法）、
// 都不合格即 BEAD_BUS2_ASSET_NOT_ADMITTED、同输入同输出。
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
    { candidates: 2, count: 1, seed: 7, ...params },
    { evidence: evidences, children: { story_1: storyOk(), story_2: storyOk(), ...children } },
  );

const SLOW = { timeout: 60_000 };

describe("backdrop_openai", SLOW, () => {
  test("one optional opaque image child per candidate; a passing backdrop lands as a backdrop item", async () => {
    const { output, submitted, steps } = await run({ candidate_1: succeeded("1"), candidate_2: succeeded("2") }, [
      evidence("ev-1", calm()),
      evidence("ev-2", calm()),
    ]);
    expect(submitted.map((c) => [c.callKey, c.type, c.required])).toEqual([
      ["story_1", "texts.generate", false],
      ["story_2", "texts.generate", false],
      ["candidate_1", "images.generate", false],
      ["candidate_2", "images.generate", false],
    ]);
    for (const c of submitted.filter((s) => s.type === "images.generate")) {
      const p = c.params as { prompt: string; background: string };
      expect(p.background).toBe("opaque");
      expect(p.prompt).toMatch(/no characters/);
      expect(p.prompt).toContain(PIXEL_STORY.background);
      expect(p.prompt).not.toContain(PIXEL_STORY.subject);
    }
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
    expect(attributeIssuesOf(backdrop, item?.attributes ?? {})).toEqual([]);
    expect(backdrop.validate_content?.(item?.content.bytes ?? new Uint8Array(), item?.attributes ?? {})).toEqual([]);
    expect(reportProblems(item?.report?.bytes ?? new Uint8Array())).toEqual([]);
  });

  test("only passing candidates are picked; none passing is BEAD_BUS2_ASSET_NOT_ADMITTED naming the readings", async () => {
    const { output } = await run({ candidate_1: succeeded("1"), candidate_2: succeeded("2") }, [
      evidence("ev-1", noisy()),
      evidence("ev-2", calm()),
    ]);
    expect(output.items).toHaveLength(1);
    expect(output.items[0]?.attributes.backdrop_hit).toBe(true);
    await expect(
      run({ candidate_1: succeeded("1") }, [evidence("ev-1", noisy())], { candidates: 1 }),
    ).rejects.toMatchObject({
      code: "BEAD_BUS2_ASSET_NOT_ADMITTED",
      detail: expect.stringContaining("hard_edges"),
    });
  });

  test("an unreadable image is not a candidate; nothing bought is BEAD_BUS2_NO_CANDIDATE", async () => {
    await expect(
      run({ candidate_1: succeeded("1") }, [evidence("ev-1", new Uint8Array([1, 2, 3]))], { candidates: 1 }),
    ).rejects.toMatchObject({ code: "BEAD_BUS2_ASSET_NOT_ADMITTED", detail: expect.stringContaining("图片无法读取") });
    await expect(
      run({ candidate_1: failed("PROVIDER_ERROR"), candidate_2: failed("PROVIDER_ERROR") }, []),
    ).rejects.toMatchObject({ code: "BEAD_BUS2_NO_CANDIDATE" });
  });

  test("same evidence and seed, same backdrop", async () => {
    const once = () => run({ candidate_1: succeeded("1") }, [evidence("ev-1", calm())], { candidates: 1 });
    const [a, b] = [await once(), await once()];
    expect(Buffer.from(a.output.items[0]?.content.bytes ?? [])).toEqual(
      Buffer.from(b.output.items[0]?.content.bytes ?? []),
    );
  });
});
