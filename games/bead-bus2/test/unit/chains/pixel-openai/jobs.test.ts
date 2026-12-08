// 整张出图链路的编排（B2-0017 §1、§4）：harness + 假供应商。每张候选一个写故事子 Job 与一个可选的 `images.generate`
// 子 Job（故事的主体与背景、画布网格写进提示词）、步骤 draw / prompt / restore、成功落件（链路属性、卡、保真分、报告）、
// 部分失败照常出图、失败码优先级（写故事失败 → 不合格 → 原来的码）、给定故事不调文本模型、重放、同输入同输出。
import { type ReportDocument, reportProblems } from "@erp4/sdk";
import { encodePng } from "@erp4/sdk/png";
import { attributeIssuesOf } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { artwork } from "../../../../module.ts";
import { artPixelOpenai, PIXEL_OPENAI } from "../../../../src/server/art/chains/pixel-openai/pixel-art.ts";
import { CARDS, candidateSeeds } from "../../../../src/server/card/index.ts";
import { evidence, failed, runOrchestrated, succeeded } from "../../support/jobs.ts";
import { PIXEL_STORY, storyOk } from "../../support/plans.ts";
import { pixelArtGrid, renderFakeAi } from "./render.ts";

const AI_LIKE = { scale: 10, jitter: 0.15, blur: 1, shift: 6, noise: 4, seed: 5n } as const;
const scene = () => encodePng(renderFakeAi(pixelArtGrid(38, 52, 21n), AI_LIKE).image);
const reportOf = (bytes: Uint8Array | undefined) =>
  JSON.parse(new TextDecoder().decode(bytes ?? new Uint8Array())) as ReportDocument;

type Children = NonNullable<NonNullable<Parameters<typeof runOrchestrated>[2]>["children"]>;
/** 默认两份故事都写成；用例可覆盖。 */
const runPixel = (children: Children, evidences: ReturnType<typeof evidence>[], params: Record<string, unknown> = {}) =>
  runOrchestrated(
    artPixelOpenai,
    { candidates: 2, count: 1, seed: 7, ...params },
    { evidence: evidences, children: { story_1: storyOk(), story_2: storyOk(), ...children } },
  );

// 每个用例跑整条 Job（还原 + 评估 + 报告），机器忙时单个用例会超过默认的 5 s。
const SLOW = { timeout: 60_000 };

test("candidate seeds are one sequence per root seed: the n-th card is the same in any paid chain", () => {
  expect(candidateSeeds(7, 3)).toEqual(candidateSeeds(7, 3));
  expect(candidateSeeds(7, 1)[0]).toBe(candidateSeeds(7, 3)[0]);
});

describe("art_pixel_openai", SLOW, () => {
  test("a story then an image child per candidate; the picked grid lands as an artwork with its card", async () => {
    const { output, submitted, steps } = await runPixel({ candidate_1: succeeded("1"), candidate_2: succeeded("2") }, [
      evidence("ev-1", scene()),
      evidence("ev-2", scene()),
    ]);
    expect(submitted.map((c) => [c.callKey, c.type, c.required])).toEqual([
      ["story_1", "texts.generate", false],
      ["story_2", "texts.generate", false],
      ["candidate_1", "images.generate", false],
      ["candidate_2", "images.generate", false],
    ]);
    expect(submitted[0]?.params).toMatchObject({ output: { kind: "JSON", name: "bead_story_pixel" } });
    expect(submitted[2]?.params).toEqual({
      prompt: expect.stringMatching(
        /^Very low-resolution pixel art for a bead puzzle game[\s\S]*38 pixels wide and 57 pixels tall/,
      ),
      size: "1024x1536",
      quality: "low",
      background: "opaque",
    });
    expect(steps).toEqual(["draw", "prompt", "restore"]);
    // 提示词填进故事的主体与背景；没填颜色数时写进按子种子抽到的颜色数。
    for (const c of submitted.slice(2)) {
      const { prompt } = c.params as { prompt: string };
      expect(prompt).toContain(PIXEL_STORY.subject);
      expect(prompt).toContain(PIXEL_STORY.background);
      expect(prompt).toMatch(/about (\d+) colors in total/);
    }
    expect(output.items).toHaveLength(1);
    const item = output.items[0];
    expect(item?.attributes).toMatchObject({
      chain: "art_pixel_openai",
      chain_version: PIXEL_OPENAI.version,
      source_kind: "generated",
      vocab_version: CARDS.version,
      title: PIXEL_STORY.title,
      card: expect.stringMatching(/^subject=.+;framing=.+;/),
    });
    expect(item?.attributes.fidelity).toBeGreaterThan(0.8);
    expect(attributeIssuesOf(artwork, item?.attributes ?? {})).toEqual([]);
    expect(artwork.validate_content?.(item?.content.bytes ?? new Uint8Array(), item?.attributes ?? {})).toEqual([]);
    expect(reportProblems(item?.report?.bytes ?? new Uint8Array())).toEqual([]);
    const section = reportOf(item?.report?.bytes).blocks.find(
      (b) => b.kind === "SECTION" && b.title === "抽卡、写故事、生图与还原",
    );
    expect(section).toBeDefined();
  });

  test("a failed child is skipped and named in the report", async () => {
    const { output } = await runPixel({ candidate_1: failed("PROVIDER_ERROR"), candidate_2: succeeded("2") }, [
      evidence("ev-2", scene()),
    ]);
    expect(output.items).toHaveLength(1);
    expect(new TextDecoder().decode(output.items[0]?.report?.bytes)).toContain("candidate_1 PROVIDER_ERROR");
  });

  test("nothing bought: BEAD_BUS2_NO_CANDIDATE, or IMAGE_PURCHASE_HALTED when spending is unknown", async () => {
    await expect(
      runPixel({ candidate_1: failed("PROVIDER_ERROR"), candidate_2: failed("PROVIDER_ERROR") }, []),
    ).rejects.toMatchObject({ code: "BEAD_BUS2_NO_CANDIDATE" });
    await expect(
      runPixel({ candidate_1: failed("COST_UNKNOWN"), candidate_2: failed("PROVIDER_ERROR") }, []),
    ).rejects.toMatchObject({ code: "IMAGE_PURCHASE_HALTED" });
  });

  test("an unreadable image is not a candidate; with none left the job is not admitted", async () => {
    await expect(
      runPixel({ candidate_1: succeeded("1") }, [evidence("ev-1", new Uint8Array([1, 2, 3]))], { candidates: 1 }),
    ).rejects.toMatchObject({
      code: "BEAD_BUS2_ARTWORK_NOT_ADMITTED",
      detail: expect.stringContaining("图片无法读取"),
    });
  });

  test("a given card word goes to the story writer; given stories skip the text model and leave the card empty", async () => {
    const drawn = await runPixel({ candidate_1: succeeded("1") }, [evidence("ev-1", scene())], {
      candidates: 1,
      card: { subject: "sea serpent" },
      quality: "medium",
    });
    expect(JSON.stringify(drawn.submitted[0]?.params)).toContain("subject · subject: sea serpent");
    expect(drawn.submitted[1]?.params).toMatchObject({ quality: "medium" });
    const story = { ...PIXEL_STORY, title: "海蛇", subject: "a happy panda" };
    const given = await runPixel({ candidate_1: succeeded("1") }, [evidence("ev-1", scene())], {
      candidates: 1,
      stories: [story],
    });
    expect(given.submitted.map((c) => c.callKey)).toEqual(["candidate_1"]);
    expect((given.submitted[0]?.params as { prompt: string } | undefined)?.prompt).toContain("a happy panda");
    expect(given.output.items[0]?.attributes).toMatchObject({ title: "海蛇" });
    expect(given.output.items[0]?.attributes).not.toHaveProperty("card");
  });

  test("failure codes: a failed story only skips its candidate; all failed is WRITE_FAILED, all unusable WRITE_INVALID", async () => {
    const one = await runPixel({ story_1: failed("TEXT_PROVIDER_UNAVAILABLE"), candidate_2: succeeded("2") }, [
      evidence("ev-2", scene()),
    ]);
    expect(one.submitted.map((c) => c.callKey)).toEqual(["story_1", "story_2", "candidate_2"]);
    expect(new TextDecoder().decode(one.output.items[0]?.report?.bytes)).toContain("写故事失败");
    await expect(
      runPixel({ story_1: failed("TEXT_PROVIDER_UNAVAILABLE"), story_2: storyOk({ ...PIXEL_STORY, title: "" }) }, []),
    ).rejects.toMatchObject({ code: "BEAD_BUS2_WRITE_FAILED" });
    await expect(
      runPixel({ story_1: storyOk({ title: "x" }), story_2: storyOk({ ...PIXEL_STORY, subject: "猫" }) }, []),
    ).rejects.toMatchObject({ code: "BEAD_BUS2_WRITE_INVALID", detail: expect.stringContaining("subject") });
    // 有写故事失败、买到的图又都不合格：报 WRITE_FAILED（重试只重跑失败的写故事）。
    await expect(
      runPixel({ story_1: failed("TEXT_PROVIDER_UNAVAILABLE"), candidate_2: succeeded("2") }, [
        evidence("ev-2", new Uint8Array([1, 2, 3])),
      ]),
    ).rejects.toMatchObject({ code: "BEAD_BUS2_WRITE_FAILED" });
  });

  test("replay: given bought images, nothing is bought and the same artwork lands for free", async () => {
    const bought = await runPixel({ candidate_1: succeeded("1") }, [evidence("ev-1", scene())], { candidates: 1 });
    const replay = await runPixel({}, [evidence("ev-1", scene())], { candidates: 1, evidence: ["ev-1"] });
    expect(replay.submitted).toEqual([]);
    expect(replay.steps).toEqual(["draw", "prompt", "restore"]);
    expect(Buffer.from(replay.output.items[0]?.content.bytes ?? [])).toEqual(
      Buffer.from(bought.output.items[0]?.content.bytes ?? []),
    );
    expect(new TextDecoder().decode(replay.output.items[0]?.report?.bytes)).toContain("已买原图（重放）");
  });

  test("replay needs one bought image per candidate", async () => {
    await expect(runPixel({}, [evidence("ev-1", scene())], { candidates: 2, evidence: ["ev-1"] })).rejects.toThrow(
      /候选数/,
    );
  });

  test("same evidence and seed, same artwork", async () => {
    const run = () => runPixel({ candidate_1: succeeded("1") }, [evidence("ev-1", scene())], { candidates: 1 });
    const [a, b] = [await run(), await run()];
    expect(Buffer.from(a.output.items[0]?.content.bytes ?? [])).toEqual(
      Buffer.from(b.output.items[0]?.content.bytes ?? []),
    );
  });
});
