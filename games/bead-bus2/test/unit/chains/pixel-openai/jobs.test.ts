// 抽卡与整张出图链路的编排（B2-0017 §1、§4）：抽卡（同种子同卡、各项按池与权重、覆盖项、词库严格校验）；harness + 假
// 供应商跑整张出图：每个候选一个可选的 `images.generate` 子 Job（画布网格写进提示词）、步骤 draw / restore、成功落件
// （链路属性、取景、保真分、报告「生图与还原」）、部分失败照常出图、全部买不到（花费不明即熔断）、图读不了即不准入、
// 手写主体进提示词、同输入同输出。
import { type ReportDocument, reportProblems } from "@erp4/sdk";
import { encodePng } from "@erp4/sdk/png";
import { attributeIssuesOf } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { artwork } from "../../../../module.ts";
import { drawCard, FRAMINGS, LOOK, parseLookData } from "../../../../src/server/art/chains/pixel-openai/look.ts";
import { candidateSeeds, dataVersion } from "../../../../src/server/art/chains/pixel-openai/orchestrate.ts";
import { artPixelOpenai, PIXEL_OPENAI } from "../../../../src/server/art/chains/pixel-openai/pixel-art.ts";
import { VOCAB } from "../../../../src/server/vocab-data.ts";
import { evidence, failed, runOrchestrated, succeeded } from "../../support/jobs.ts";
import { pixelArtGrid, renderFakeAi } from "./render.ts";

const AI_LIKE = { scale: 10, jitter: 0.15, blur: 1, shift: 6, noise: 4, seed: 5n } as const;
const scene = () => encodePng(renderFakeAi(pixelArtGrid(38, 52, 21n), AI_LIKE).image);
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

const cards = (n: number, step = 104729n) => Array.from({ length: n }, (_, i) => drawCard(BigInt(i) * step));

describe("card draw", () => {
  test("same seed, same card; seeds spread over scenes, schemes, framings and color counts from the pools", () => {
    expect(drawCard(42n)).toEqual(drawCard(42n));
    const drawn = cards(256);
    for (const c of drawn) {
      expect(LOOK.scenes.items.some((i) => i.en === c.scene)).toBe(true);
      expect(LOOK.schemes.items.some((i) => i.en === c.scheme)).toBe(true);
      expect(LOOK.color_counts.items.some((i) => i.colors === c.colors)).toBe(true);
      expect(LOOK.framings.items.some((i) => i.key === c.framing && i.en === c.framing_en)).toBe(true);
      expect(c.interaction === null || LOOK.interactions.items.some((i) => i.en === c.interaction)).toBe(true);
    }
    expect(new Set(drawn.map((c) => c.scene)).size).toBeGreaterThan(LOOK.scenes.items.length / 2);
    expect(new Set(drawn.map((c) => c.scheme)).size).toBeGreaterThan(LOOK.schemes.items.length / 2);
    expect(new Set(drawn.map((c) => c.framing)).size).toBeGreaterThan(1);
  });

  test("a character comes from the character pools, an object from the object pool", () => {
    const words = new Set(VOCAB.characterPools.flatMap((p) => p.available));
    const drawn = cards(256);
    for (const c of drawn)
      expect(
        c.subject_kind === "character" ? words.has(c.subject) : LOOK.objects.items.some((i) => i.en === c.subject),
      ).toBe(true);
    expect(new Set(drawn.map((c) => c.subject_kind)).size).toBe(2);
  });

  test("overrides: a hand-written subject is a character, a given framing and color count are used as is", () => {
    const card = drawCard(9n, { subject_en: " a happy panda ", framing: "head", colors: 11 });
    expect(card).toMatchObject({ subject: "a happy panda", subject_kind: "character", framing: "head", colors: 11 });
    // 覆盖项不改其余各项的抽签。
    const plain = drawCard(9n);
    expect([card.scene, card.accessory, card.scheme, card.interaction]).toEqual([
      plain.scene,
      plain.accessory,
      plain.scheme,
      plain.interaction,
    ]);
  });

  test("candidate seeds are one sequence per root seed: the n-th card is the same in any paid chain", () => {
    expect(candidateSeeds(7, 3)).toEqual(candidateSeeds(7, 3));
    expect(candidateSeeds(7, 1)[0]).toBe(candidateSeeds(7, 3)[0]);
  });

  const { version: _version, ...rawLook } = LOOK;
  test("the pools are data: the draw follows the file's weights, and a malformed or duplicated pool is refused", () => {
    const only = (en: string) => ({ name: "池", note: "", items: [{ en, weight: 1 }] });
    const data = parseLookData({
      ...rawLook,
      scenes: only("a tiny test room"),
      schemes: {
        name: "配色",
        note: "",
        items: [
          { en: "red and blue", weight: 1 },
          { en: "green and pink", weight: 1000 },
        ],
      },
      color_counts: { name: "颜色数", note: "", items: [{ colors: 9, weight: 1 }] },
      subject_kinds: { name: "类别", note: "", items: [{ key: "object", weight: 1 }] },
      objects: only("a test teapot"),
    });
    const drawn = Array.from({ length: 64 }, (_, i) => drawCard(BigInt(i), {}, data));
    expect(new Set(drawn.map((c) => c.scene))).toEqual(new Set(["a tiny test room"]));
    expect(new Set(drawn.map((c) => c.subject))).toEqual(new Set(["a test teapot"]));
    expect(drawn.filter((c) => c.scheme === "green and pink").length).toBeGreaterThan(60);
    expect(drawn.every((c) => c.colors === 9)).toBe(true);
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
    const someFramings = { ...rawLook.framings, items: rawLook.framings.items.filter((i) => i.key !== "head") };
    expect(() => parseLookData({ ...rawLook, framings: someFramings })).toThrow(/"head" has no phrase/);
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
        /^Very low-resolution pixel art for a bead puzzle game[\s\S]*38 pixels wide and 57 pixels tall/,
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
    expect(FRAMINGS).toContain(item?.attributes.framing);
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
  });

  test("the artwork is named after its subject; the chain is an attribute, not part of the name", async () => {
    const { output } = await runPixel({ candidate_1: succeeded("1") }, [evidence("ev-1", scene())], {
      candidates: 1,
      subject_en: "sea serpent",
    });
    expect(output.items[0]?.attributes).toMatchObject({ title: "sea serpent", chain: "art_pixel_openai" });
  });

  test("replay: given bought images, nothing is bought and the same artwork lands for free", async () => {
    const bought = await runPixel({ candidate_1: succeeded("1") }, [evidence("ev-1", scene())], { candidates: 1 });
    const replay = await runPixel({}, [evidence("ev-1", scene())], { candidates: 1, evidence: ["ev-1"] });
    expect(replay.submitted).toEqual([]);
    expect(replay.steps).toEqual(["draw", "restore"]);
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
