// 两条 OpenAI 像素画链路的编排（B2-0016 §7）：harness + 假供应商。每个候选一个可选的 `images.generate` 子 Job（请求的
// 画布、质量、背景）、步骤 draw / restore、成功落件（链路属性、保真分、报告「生图与还原」）、部分失败照常出图、全部买不到
// （花费不明即熔断）、图读不了或没有主体即不准入、手写主体进提示词、同输入同输出。
import { type ReportDocument, reportProblems } from "@erp4/sdk";
import { encodePng } from "@erp4/sdk/png";
import { attributeIssuesOf } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { artwork } from "../../../../module.ts";
import { drawColorCount, LOOK, parseLookData, pixelLook } from "../../../../src/server/art/chains/pixel-openai/look.ts";
import { dataVersion, drawSubjects } from "../../../../src/server/art/chains/pixel-openai/orchestrate.ts";
import { artPixelOpenai, PIXEL_OPENAI } from "../../../../src/server/art/chains/pixel-openai/pixel-art.ts";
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
    expect(scenes.size).toBeGreaterThan(LOOK.scenes.items.length / 2);
  });

  test("the color scheme is drawn by weight from the scheme table and spreads over schemes", () => {
    const drawn = Array.from({ length: 256 }, (_, i) => pixelLook(BigInt(i) * 104729n).scheme);
    for (const d of drawn) expect(LOOK.schemes.items.some((s) => s.en === d)).toBe(true);
    expect(new Set(drawn).size).toBeGreaterThan(LOOK.schemes.items.length / 2);
  });

  test("without a color count each candidate draws one from the table by its sub-seed", () => {
    expect(drawColorCount(42n)).toBe(drawColorCount(42n));
    const drawn = Array.from({ length: 256 }, (_, i) => drawColorCount(BigInt(i) * 104729n));
    for (const d of drawn) expect(LOOK.color_counts.items.some((c) => c.colors === d)).toBe(true);
    expect(new Set(drawn).size).toBeGreaterThan(LOOK.color_counts.items.length / 2);
  });

  const { version: _version, ...rawLook } = LOOK;
  test("the pools are data: the draw follows the file's weights, and a malformed or duplicated pool is refused", () => {
    // 只有一项权重非零的池：张张抽到它。
    const only = (en: string) => ({ name: "池", note: "", items: [{ en, weight: 1 }] });
    const data = parseLookData({
      scenes: only("a tiny test room"),
      accessories: only("a test hat"),
      schemes: {
        name: "配色",
        note: "",
        items: [
          { en: "red and blue", weight: 1 },
          { en: "green and pink", weight: 1000 },
        ],
      },
      color_counts: { name: "颜色数", note: "", items: [{ colors: 9, weight: 1 }] },
    });
    const looks = Array.from({ length: 64 }, (_, i) => pixelLook(BigInt(i), data));
    expect(new Set(looks.map((l) => l.scene))).toEqual(new Set(["a tiny test room"]));
    expect(looks.filter((l) => l.scheme === "green and pink").length).toBeGreaterThan(60);
    expect(drawColorCount(7n, data)).toBe(9);
    expect(() => parseLookData({ ...rawLook, scenes: { name: "x", note: "", items: [] } })).toThrow();
    expect(() =>
      parseLookData({
        ...rawLook,
        accessories: {
          name: "x",
          note: "",
          items: [
            { en: "a hat", weight: 1 },
            { en: "A hat", weight: 2 },
          ],
        },
      }),
    ).toThrow(/listed more than once/);
    expect(() => parseLookData({ ...rawLook, extra: 1 })).toThrow();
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
      expect(LOOK.scenes.items.some((sc) => (c.params as { prompt: string }).prompt.includes(sc.en))).toBe(true);
    // 没填颜色数：每张的提示词写进按子种子抽到的颜色数。
    for (const c of submitted) expect((c.params as { prompt: string }).prompt).toMatch(/about (\d+) colors in total/);
    expect(output.items).toHaveLength(1);
    const item = output.items[0];
    expect(item?.attributes).toMatchObject({
      chain: "art_pixel_openai",
      chain_version: PIXEL_OPENAI.version,
      source_kind: "generated",
      vocab_version: dataVersion(),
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

  test("the artwork is named after its subject; the chain is an attribute, not part of the name", async () => {
    const { output } = await runPixel({ candidate_1: succeeded("1") }, [evidence("ev-1", scene())], {
      candidates: 1,
      subject_en: "sea serpent",
    });
    expect(output.items[0]?.attributes).toMatchObject({ title: "sea serpent", chain: "art_pixel_openai" });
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
  const children = { candidate_1_sprite: succeeded("s"), candidate_1_background: succeeded("b") };
  const run = (
    spriteBytes: Uint8Array,
    params: Record<string, unknown> = {},
    kids: Record<string, unknown> = children,
  ) =>
    runOrchestrated(
      artOpenaiSprite,
      { candidates: 1, count: 1, seed: 3, ...params },
      { evidence: [evidence("ev-s", spriteBytes), evidence("ev-b", scene())], children: kids as typeof children },
    );

  test("buys a transparent sprite and a background per candidate and lands one full composed grid", async () => {
    const { output, submitted } = await run(sprite());
    expect(submitted.map((c) => [c.callKey, (c.params as { background: string }).background])).toEqual([
      ["candidate_1_sprite", "transparent"],
      ["candidate_1_background", "opaque"],
    ]);
    expect(submitted[0]?.params).toMatchObject({
      prompt: expect.stringMatching(/pixel art sprite[\s\S]*transparent background/),
    });
    expect(submitted[1]?.params).toMatchObject({ prompt: expect.stringMatching(/background[\s\S]*no characters/) });
    // 场景来自抽签池。
    const backgroundPrompt = String((submitted[1]?.params as { prompt?: string } | undefined)?.prompt);
    expect(LOOK.scenes.items.some((sc) => backgroundPrompt.includes(sc.en))).toBe(true);
    const item = output.items[0];
    expect(item?.attributes).toMatchObject({
      chain: "art_openai_sprite",
      chain_version: OPENAI_SPRITE.version,
      vocab_version: dataVersion(),
    });
    expect(item?.attributes.fidelity).toBeGreaterThan(0.8);
    expect(artwork.validate_content?.(item?.content.bytes ?? new Uint8Array(), item?.attributes ?? {})).toEqual([]);
    expect(reportProblems(item?.report?.bytes ?? new Uint8Array())).toEqual([]);
  });

  test("same evidence and seed, same artwork", async () => {
    const bytes = sprite();
    const [a, b] = [await run(bytes), await run(bytes)];
    expect(Buffer.from(a.output.items[0]?.content.bytes ?? [])).toEqual(
      Buffer.from(b.output.items[0]?.content.bytes ?? []),
    );
  });

  test("a candidate whose background was not bought is not a candidate", async () => {
    await expect(
      run(sprite(), {}, { candidate_1_sprite: succeeded("s"), candidate_1_background: failed("IMAGE_PROVIDER_ERROR") }),
    ).rejects.toMatchObject({ code: "BEAD_BUS2_NO_CANDIDATE" });
  });

  test("a sprite with neither a transparent nor a plain background is not admitted", async () => {
    await expect(run(scene())).rejects.toMatchObject({
      code: "BEAD_BUS2_ARTWORK_NOT_ADMITTED",
      detail: expect.stringContaining("背景既不透明也不是纯色"),
    });
  });
});
