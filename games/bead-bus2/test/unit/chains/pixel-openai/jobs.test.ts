// 两条 OpenAI 像素画链路的编排（B2-0016 §7）：harness + 假供应商。每个候选一个可选的 `images.generate` 子 Job（请求的
// 画布、质量、背景）、步骤 draw / restore、成功落件（链路属性、保真分、报告「生图与还原」）、部分失败照常出图、全部买不到
// （花费不明即熔断）、图读不了或没有主体即不准入、手写主体进提示词、同输入同输出。
import { type ReportDocument, reportProblems } from "@erp4/sdk";
import { encodePng } from "@erp4/sdk/png";
import { attributeIssuesOf } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { artwork } from "../../../../module.ts";
import {
  COLOR_COUNT_WEIGHTS,
  drawColorCount,
  drawSubjects,
} from "../../../../src/server/art/chains/pixel-openai/orchestrate.ts";
import {
  artPixelOpenai,
  PIXEL_OPENAI,
  PIXEL_SCENES,
  PIXEL_SCHEMES,
  pixelLook,
} from "../../../../src/server/art/chains/pixel-openai/pixel-art.ts";
import { artOpenaiSprite, OPENAI_SPRITE } from "../../../../src/server/art/chains/pixel-openai/sprite.ts";
import { evidence, failed, runOrchestrated, succeeded } from "../../support/jobs.ts";
import { pixelArtGrid, renderFakeAi } from "./render.ts";

const AI_LIKE = { scale: 10, jitter: 0.15, blur: 1, shift: 6, noise: 4, seed: 5n } as const;
const scene = () => encodePng(renderFakeAi(pixelArtGrid(38, 52, 21n), AI_LIKE).image);
/** 透明底上的一个椭圆角色：白脸、黑眼、红身。 */
const spriteGrid = () => {
  const [w, h] = [22, 30];
  const rows = Array.from({ length: h }, (_, y) =>
    Array.from({ length: w }, (_, x) => {
      const [u, v] = [(x - w / 2 + 0.5) / (w / 2), (y - h / 2 + 0.5) / (h / 2)];
      if (u * u + v * v > 0.9) return ".";
      if (y > h * 0.55) return "j";
      return (y === 8 || y === 9) && (x === 7 || x === 14) ? "a" : "d";
    }).join(""),
  );
  return { width: w, height: h, rows };
};
const sprite = () => encodePng(renderFakeAi(spriteGrid(), { ...AI_LIKE, scale: 8 }).image);
const reportOf = (bytes: Uint8Array | undefined) =>
  JSON.parse(new TextDecoder().decode(bytes ?? new Uint8Array())) as ReportDocument;

const runPixel = (
  children: Parameters<typeof runOrchestrated>[2] extends infer O
    ? O extends { children?: infer C }
      ? C
      : never
    : never,
  evidences: ReturnType<typeof evidence>[],
  params: Record<string, unknown> = {},
) =>
  runOrchestrated(artPixelOpenai, { candidates: 2, count: 1, seed: 7, ...params }, { evidence: evidences, children });

// 每个用例跑整条 Job（还原 + 评估 + 报告），机器忙时单个用例会超过默认的 5 s。
const SLOW = { timeout: 60_000 };

describe("art_pixel_openai: look", () => {
  test("each candidate's scene and accessory come from its sub-seed: same seed, same look; seeds spread over scenes", () => {
    expect(pixelLook(42n)).toEqual(pixelLook(42n));
    const scenes = new Set(Array.from({ length: 64 }, (_, i) => pixelLook(BigInt(i) * 7919n).scene));
    expect(scenes.size).toBeGreaterThan(PIXEL_SCENES.length / 2);
  });

  test("the color scheme is drawn by weight from the scheme table and spreads over schemes", () => {
    const drawn = Array.from({ length: 256 }, (_, i) => pixelLook(BigInt(i) * 104729n).scheme);
    for (const d of drawn) expect(PIXEL_SCHEMES.some((s) => s.colors === d)).toBe(true);
    expect(new Set(drawn).size).toBeGreaterThan(PIXEL_SCHEMES.length / 2);
  });

  test("without a color count each candidate draws one from the table by its sub-seed", () => {
    expect(drawColorCount(42n)).toBe(drawColorCount(42n));
    const drawn = Array.from({ length: 256 }, (_, i) => drawColorCount(BigInt(i) * 104729n));
    for (const d of drawn) expect(COLOR_COUNT_WEIGHTS.some((c) => c.colors === d)).toBe(true);
    expect(new Set(drawn).size).toBeGreaterThan(COLOR_COUNT_WEIGHTS.length / 2);
  });
});

describe("art_pixel_openai", SLOW, () => {
  test("one optional image child per candidate, draw and restore steps, the picked grid lands as an artwork", async () => {
    const { output, submitted, steps } = await runPixel({ candidate_1: succeeded("1"), candidate_2: succeeded("2") }, [
      evidence("ev-1", scene()),
      evidence("ev-2", scene()),
    ]);
    expect(submitted.map((c) => [c.callKey, c.type, c.required])).toEqual([
      ["candidate_1", "images.generate", false],
      ["candidate_2", "images.generate", false],
    ]);
    expect(submitted[0]?.params).toEqual({
      prompt: expect.stringMatching(
        /^Very low-resolution pixel art for a bead puzzle game[\s\S]*38 pixels wide and 52 pixels tall/,
      ),
      size: "1024x1536",
      quality: "low",
      background: "opaque",
    });
    expect(steps).toEqual(["draw", "restore"]);
    // 每张的提示词都写进了一个场景表里的场景。
    for (const c of submitted)
      expect(PIXEL_SCENES.some((sc) => (c.params as { prompt: string }).prompt.includes(sc))).toBe(true);
    // 没填颜色数：每张的提示词写进按子种子抽到的颜色数。
    for (const c of submitted) expect((c.params as { prompt: string }).prompt).toMatch(/about (\d+) colors in total/);
    expect(output.items).toHaveLength(1);
    const item = output.items[0];
    expect(item?.attributes).toMatchObject({
      chain: "art_pixel_openai",
      chain_version: PIXEL_OPENAI.version,
      source_kind: "generated",
    });
    expect(item?.attributes.fidelity).toBeGreaterThan(0.8);
    expect(attributeIssuesOf(artwork, item?.attributes ?? {})).toEqual([]);
    expect(artwork.validate_content?.(item?.content.bytes ?? new Uint8Array(), item?.attributes ?? {})).toEqual([]);
    expect(reportProblems(item?.report?.bytes ?? new Uint8Array())).toEqual([]);
    const section = reportOf(item?.report?.bytes).blocks.find((b) => b.kind === "SECTION" && b.title === "生图与还原");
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

  test("a hand-written subject goes into every prompt; drawn subjects follow the seed", async () => {
    const { submitted } = await runPixel(
      { candidate_1: succeeded("1"), candidate_2: succeeded("2") },
      [evidence("ev-1", scene()), evidence("ev-2", scene())],
      { subject_en: "a happy panda", quality: "medium" },
    );
    for (const c of submitted)
      expect(c.params).toMatchObject({ prompt: expect.stringContaining("a happy panda"), quality: "medium" });
    expect(drawSubjects(7, 3)).toEqual(drawSubjects(7, 3));
  });

  test("same evidence and seed, same artwork", async () => {
    const run = () => runPixel({ candidate_1: succeeded("1") }, [evidence("ev-1", scene())], { candidates: 1 });
    const [a, b] = [await run(), await run()];
    expect(Buffer.from(a.output.items[0]?.content.bytes ?? [])).toEqual(
      Buffer.from(b.output.items[0]?.content.bytes ?? []),
    );
  });
});

describe("art_openai_sprite", SLOW, () => {
  const run = (bytes: Uint8Array, params: Record<string, unknown> = {}) =>
    runOrchestrated(
      artOpenaiSprite,
      { candidates: 1, count: 1, seed: 3, ...params },
      { evidence: [evidence("ev-1", bytes)], children: { candidate_1: succeeded("1") } },
    );

  test("asks for a transparent sprite and lands a full grid with the subject on a busy background", async () => {
    const { output, submitted } = await run(sprite());
    expect(submitted[0]?.params).toMatchObject({
      prompt: expect.stringMatching(/pixel art sprite of [\s\S]*transparent background/),
      size: "1024x1536",
      background: "transparent",
    });
    const item = output.items[0];
    expect(item?.attributes).toMatchObject({ chain: "art_openai_sprite", chain_version: OPENAI_SPRITE.version });
    expect(item?.attributes.fidelity).toBeGreaterThan(0.8);
    expect(artwork.validate_content?.(item?.content.bytes ?? new Uint8Array(), item?.attributes ?? {})).toEqual([]);
    expect(reportProblems(item?.report?.bytes ?? new Uint8Array())).toEqual([]);
  });

  test("the background follows the seed (same seed same grid, another seed another grid)", async () => {
    const bytes = sprite();
    const [a, b, c] = [await run(bytes), await run(bytes), await run(bytes, { seed: 4 })];
    const png = (r: typeof a) => Buffer.from(r.output.items[0]?.content.bytes ?? []);
    expect(png(a)).toEqual(png(b));
    expect(png(c)).not.toEqual(png(a));
  });

  test("an image with neither a transparent nor a plain background is not admitted", async () => {
    await expect(run(scene())).rejects.toMatchObject({
      code: "BEAD_BUS2_ARTWORK_NOT_ADMITTED",
      detail: expect.stringContaining("背景既不透明也不是纯色"),
    });
  });
});
