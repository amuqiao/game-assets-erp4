// 角色层链路「OpenAI 角色」（B2-0017 §4）：harness + 假供应商。每张候选一个写故事子 Job 与一个可选的透明底
// `images.generate` 子 Job（故事的主体进提示词，背景不进）、按画面网格还原成画面大小的透明层、合格的落成角色件（属性过产品校验、原件过 validate_content、
// 报告合法）、没有描边的不合格、同输入同输出。格距量法另测。
import { reportProblems } from "@erp4/sdk";
import { decodePng, encodePng } from "@erp4/sdk/png";
import { attributeIssuesOf } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { sprite } from "../../../../module.ts";
import { cellPeriod, spriteLabels } from "../../../../src/server/art/chains/pixel-openai/pixel.ts";
import { edgeProfiles } from "../../../../src/server/art/chains/pixel-openai/restore.ts";
import { OPENAI_SPRITE_ASSET, spriteOpenai } from "../../../../src/server/art/chains/pixel-openai/sprite-openai.ts";
import { evidence, runOrchestrated, succeeded } from "../../support/jobs.ts";
import { PIXEL_STORY, storyOk } from "../../support/plans.ts";
import { outlinedSpriteGrid, renderFakeAi } from "./render.ts";

const AI_LIKE = { jitter: 0.15, blur: 1, shift: 4, noise: 2, seed: 1n } as const;
const drawn = (grid = outlinedSpriteGrid(38, 52), scale = 20) =>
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
    { candidates: 1, count: 1, seed: 7, ...params },
    { evidence: evidences, children: { story_1: storyOk(), ...children } },
  );

const SLOW = { timeout: 60_000 };

describe("cell period", () => {
  test("the period is shared by both axes: box ÷ period gives the drawn cell counts at any scale", () => {
    for (const scale of [14, 20, 24]) {
      const image = decodePng(drawn(outlinedSpriteGrid(), scale));
      const found = spriteLabels(image);
      if (!found.ok) throw new Error(found.problem);
      const edges = edgeProfiles(image, found.box);
      const period = cellPeriod(edges.x, edges.y) as number;
      expect(Math.abs(found.box.h / period - 40)).toBeLessThanOrEqual(1);
      expect(Math.abs(found.box.w / period - 24)).toBeLessThanOrEqual(1);
    }
  });

  test("no edges, no period", () => {
    expect(cellPeriod(new Float64Array(200), new Float64Array(300))).toBeNull();
  });
});

describe("sprite_openai", SLOW, () => {
  test("a story child, then one optional transparent image child; the sprite lands with the story title and card", async () => {
    const { output, submitted, steps } = await run({ candidate_1: succeeded("1") }, [evidence("ev-1", drawn())], {
      card: { subject: "cat" },
    });
    expect(submitted.map((c) => [c.callKey, c.type, c.required])).toEqual([
      ["story_1", "texts.generate", false],
      ["candidate_1", "images.generate", false],
    ]);
    expect(JSON.stringify(submitted[0]?.params)).toContain("subject · subject: cat");
    expect(submitted[1]?.params).toMatchObject({
      background: "transparent",
      prompt: expect.stringMatching(/surfing on a slice of pizza[\s\S]*38 pixels wide and 57 pixels tall/),
    });
    expect((submitted[1]?.params as { prompt: string } | undefined)?.prompt).not.toContain(PIXEL_STORY.background);
    expect(steps).toEqual(["draw", "prompt", "restore"]);
    const item = output.items[0];
    expect(item?.attributes).toMatchObject({
      title: PIXEL_STORY.title,
      size: "s38x52",
      card: expect.stringMatching(/^subject=cat;/),
      chain: OPENAI_SPRITE_ASSET.key,
      chain_version: OPENAI_SPRITE_ASSET.version,
      sprite_hit: true,
    });
    expect(attributeIssuesOf(sprite, item?.attributes ?? {})).toEqual([]);
    expect(sprite.validate_content?.(item?.content.bytes ?? new Uint8Array(), item?.attributes ?? {})).toEqual([]);
    expect(reportProblems(item?.report?.bytes ?? new Uint8Array())).toEqual([]);
  });

  test("a sprite without a dark outline is BEAD_BUS2_ASSET_NOT_ADMITTED naming the reading", async () => {
    await expect(run({ candidate_1: succeeded("1") }, [evidence("ev-1", unlined())])).rejects.toMatchObject({
      code: "BEAD_BUS2_ASSET_NOT_ADMITTED",
      detail: expect.stringContaining("outline"),
    });
  });

  test("same evidence and seed, same sprite", async () => {
    const once = () => run({ candidate_1: succeeded("1") }, [evidence("ev-1", drawn())]);
    const [a, b] = [await once(), await once()];
    expect(Buffer.from(a.output.items[0]?.content.bytes ?? [])).toEqual(
      Buffer.from(b.output.items[0]?.content.bytes ?? []),
    );
  });
});
