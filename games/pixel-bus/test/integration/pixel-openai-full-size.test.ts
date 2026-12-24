// 「OpenAI 像素画」三条出图链路在默认整图尺寸上的特征测试（B2-0017）：38×52 的画作（格宽 10 像素，380×520）、角色（格宽 20 像素，
// 760×1040）、背景（格宽 10 像素）。整条链路（还原、评估、报告）每例 1–2 秒，单例放不进 unit 的 5 秒上限的余量，
// 所以 unit 的 `jobs` / `sprite-openai` / `backdrop` 只用小图验证同样的行为，这里在真实尺寸上验证：落件的属性、报告与保真分，
// 重放（不付费、逐字节一致），同证据同种子同输出，以及角色的格距在不同放大倍数下都与两个轴一致。
import { type ReportDocument, reportProblems } from "@erp4/sdk";
import { decodePng, encodePng } from "@erp4/sdk/png";
import { attributeIssuesOf } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { artwork, backdrop, sprite } from "../../module.ts";
import { backdropOpenai, OPENAI_BACKDROP } from "../../src/server/art/chains/pixel-openai/backdrop.ts";
import { cellPeriod, spriteLabels } from "../../src/server/art/chains/pixel-openai/pixel.ts";
import { artPixelOpenai, PIXEL_OPENAI } from "../../src/server/art/chains/pixel-openai/pixel-art.ts";
import { edgeProfiles } from "../../src/server/art/chains/pixel-openai/restore.ts";
import { OPENAI_SPRITE_ASSET, spriteOpenai } from "../../src/server/art/chains/pixel-openai/sprite-openai.ts";
import { CARDS } from "../../src/server/card/index.ts";
import {
  calmBackdropGrid,
  outlinedSpriteGrid,
  pixelArtGrid,
  renderFakeAi,
} from "../unit/chains/pixel-openai/render.ts";
import { evidence, runOrchestrated, succeeded } from "../unit/support/jobs.ts";
import { BACKDROP_DESIGN, conceptOk, designOk, PIXEL_CONCEPT, PIXEL_DESIGN } from "../unit/support/plans.ts";

type Job = Parameters<typeof runOrchestrated>[0];
type Output = Awaited<ReturnType<typeof runOrchestrated>>["output"];
const bytesOf = (output: Output) => Buffer.from(output.items[0]?.content.bytes ?? []);
const reportOf = (bytes: Uint8Array | undefined) =>
  JSON.parse(new TextDecoder().decode(bytes ?? new Uint8Array())) as ReportDocument;
const run = (job: Job, png: Uint8Array, params: Record<string, unknown> = {}, bought = true) =>
  runOrchestrated(
    job,
    {
      seed: 7,
      ...(params.design || params.evidence || params.creative_card ? {} : { brief: { subject: "fox" } }),
      ...params,
    },
    {
      evidence: [evidence("ev-1", png)],
      children: {
        concept: conceptOk(),
        design: designOk(job.type === "pixel_bus.backdrop_openai" ? BACKDROP_DESIGN : PIXEL_DESIGN),
        ...(bought ? { image: succeeded("1") } : {}),
      },
    },
  );

describe("art_pixel_openai at the default 38×52", () => {
  const AI_LIKE = { scale: 10, jitter: 0.15, blur: 1, shift: 6, noise: 4, seed: 5n } as const;
  const scene = encodePng(renderFakeAi(pixelArtGrid(38, 52, 21n), AI_LIKE).image);

  test("the restored grid lands as one artwork with its card, the readability review and the report", async () => {
    const { output, submitted, steps } = await run(artPixelOpenai, scene);
    expect(submitted.map((c) => [c.callKey, c.type, c.required])).toEqual([
      ["concept", "texts.generate", false],
      ["design", "texts.generate", false],
      ["image", "images.generate", false],
      ["readability", "images.match", false],
    ]);
    const labels =
      (submitted.find((call) => call.callKey === "readability")?.params as { labels: string[] } | undefined)?.labels ??
      [];
    expect(labels[0]).toBe(`pixel art of ${PIXEL_DESIGN.focus}`);
    expect(output.items[0]?.attributes.readable).toBe("READABLE");
    expect(steps).toEqual(["draw", "prompt", "restore"]);
    expect(output.items).toHaveLength(1);
    const item = output.items[0];
    expect(item?.attributes).toMatchObject({
      chain: "art_pixel_openai",
      chain_version: PIXEL_OPENAI.version,
      source_kind: "generated",
      size: "s38x52",
      vocab_version: CARDS.version,
      title: PIXEL_DESIGN.title,
      card: PIXEL_CONCEPT.summary_zh,
    });
    expect(typeof item?.attributes.picture_loss).toBe("number");
    expect(item?.attributes.fidelity).toBeGreaterThan(0.8);
    expect(attributeIssuesOf(artwork, item?.attributes ?? {})).toEqual([]);
    expect(artwork.validate_content?.(item?.content.bytes ?? new Uint8Array(), item?.attributes ?? {})).toEqual([]);
    expect(reportProblems(item?.report?.bytes ?? new Uint8Array())).toEqual([]);
    const blocks = reportOf(item?.report?.bytes).blocks;
    expect(blocks.flatMap((b) => (b.kind === "SECTION" && b.collapsed === true ? [b.title] : []))).toEqual([
      "① 创意与美术设计",
      "② 生图",
      "③ 还原",
      "④ 评估",
      "⑤ 可读性评审",
      "生效配置",
    ]);
  });

  test("replay: a bought image alone buys nothing, writes no design and lands the same artwork for free", async () => {
    const bought = await run(artPixelOpenai, scene);
    const replay = await run(artPixelOpenai, scene, { evidence: "ev-1" }, false);
    expect(replay.submitted).toEqual([]);
    expect(replay.steps).toEqual(["draw", "prompt", "restore"]);
    expect(replay.output.items[0]?.attributes).not.toHaveProperty("card");
    expect(replay.output.items[0]?.attributes).not.toHaveProperty("readable");
    expect(replay.output.items[0]?.attributes.title).toMatch(/^原图回放/);
    expect(bytesOf(replay.output)).toEqual(bytesOf(bought.output));
    expect(new TextDecoder().decode(replay.output.items[0]?.report?.bytes)).toContain("已买原图（重放）");
    expect(replay.output.items[0]?.attributes.fidelity).toBeGreaterThan(0.8);
  });

  test("replay with the original design is byte for byte the bought artwork, still free", async () => {
    const bought = await run(artPixelOpenai, scene);
    const replay = await run(artPixelOpenai, scene, { evidence: "ev-1", design: PIXEL_DESIGN }, false);
    expect(replay.submitted.map((c) => c.type)).toEqual(["images.match"]);
    expect(bytesOf(replay.output)).toEqual(bytesOf(bought.output));
    const { card, ...rest } = bought.output.items[0]?.attributes ?? {};
    expect(card).toBeTruthy();
    expect(replay.output.items[0]?.attributes).toEqual(rest);
  });

  test("same evidence and seed preserve the artwork and its creative provenance", async () => {
    const [a, b] = [await run(artPixelOpenai, scene), await run(artPixelOpenai, scene)];
    expect(bytesOf(a.output)).toEqual(bytesOf(b.output));
    const other = await run(artPixelOpenai, scene, { seed: 8 });
    expect(
      reportOf(other.output.items[0]?.report?.bytes).blocks.some(
        (block) =>
          block.kind === "SECTION" &&
          block.blocks.some((part) => part.kind === "LIST" && part.entries.includes("抽取种子 8")),
      ),
    ).toBe(true);
  });
});

describe("sprite_openai at the default 38×52", () => {
  const AI_LIKE = { jitter: 0.15, blur: 1, shift: 4, noise: 2, seed: 1n } as const;
  const drawn = (grid = outlinedSpriteGrid(38, 52), scale = 20) =>
    encodePng(renderFakeAi(grid, { ...AI_LIKE, scale }).image);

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

  test("the sprite lands with the design title and card", async () => {
    const { output, steps } = await run(spriteOpenai, drawn(), { brief: { subject: "fox" } });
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
    expect(typeof item?.attributes.sprite_loss).toBe("number");
    expect(typeof item?.attributes.fidelity).toBe("number");
    expect(item?.attributes).not.toHaveProperty("pick_craft");
    expect(attributeIssuesOf(sprite, item?.attributes ?? {})).toEqual([]);
    expect(sprite.validate_content?.(item?.content.bytes ?? new Uint8Array(), item?.attributes ?? {})).toEqual([]);
    expect(reportProblems(item?.report?.bytes ?? new Uint8Array())).toEqual([]);
  });

  test("same evidence and seed, same sprite; a hand-written design's replay buys nothing and lands the same sprite", async () => {
    const png = drawn();
    const [a, b] = [await run(spriteOpenai, png), await run(spriteOpenai, png)];
    expect(bytesOf(a.output)).toEqual(bytesOf(b.output));
    const design = { ...PIXEL_DESIGN, title: "小猫" };
    const bought = await run(spriteOpenai, png, { design });
    expect(bought.submitted.map((c) => c.callKey)).toEqual(["image"]);
    const replay = await run(spriteOpenai, png, { design, evidence: "ev-1" }, false);
    expect(replay.submitted).toEqual([]);
    expect(bytesOf(replay.output)).toEqual(bytesOf(bought.output));
  });
});

describe("backdrop_openai at the default 38×52", () => {
  const AI_LIKE = { scale: 10, jitter: 0.15, blur: 1, shift: 6, noise: 4, seed: 5n } as const;
  const calm = encodePng(renderFakeAi(calmBackdropGrid(), AI_LIKE).image);

  test("a passing backdrop lands as one backdrop item", async () => {
    const { output, steps } = await run(backdropOpenai, calm);
    expect(steps).toEqual(["draw", "prompt", "restore"]);
    expect(output.items).toHaveLength(1);
    const item = output.items[0];
    expect(item?.attributes).toMatchObject({
      chain: OPENAI_BACKDROP.key,
      chain_version: OPENAI_BACKDROP.version,
      backdrop_hit: true,
      vocab_version: CARDS.version,
      title: PIXEL_DESIGN.title,
      card: PIXEL_CONCEPT.summary_zh,
    });
    expect(typeof item?.attributes.backdrop_loss).toBe("number");
    expect(typeof item?.attributes.fidelity).toBe("number");
    expect(item?.attributes).not.toHaveProperty("pick_craft");
    expect(attributeIssuesOf(backdrop, item?.attributes ?? {})).toEqual([]);
    expect(backdrop.validate_content?.(item?.content.bytes ?? new Uint8Array(), item?.attributes ?? {})).toEqual([]);
    expect(reportProblems(item?.report?.bytes ?? new Uint8Array())).toEqual([]);
  });

  test("a hand-written design skips the text model; replay buys nothing and lands the same backdrop", async () => {
    const bought = await run(backdropOpenai, calm, { design: PIXEL_DESIGN });
    expect(bought.submitted.map((c) => c.callKey)).toEqual(["image"]);
    const replay = await run(backdropOpenai, calm, { design: PIXEL_DESIGN, evidence: "ev-1" }, false);
    expect(replay.submitted).toEqual([]);
    expect(bytesOf(replay.output)).toEqual(bytesOf(bought.output));
  });

  test("same evidence and seed, same backdrop", async () => {
    const [a, b] = [await run(backdropOpenai, calm), await run(backdropOpenai, calm)];
    expect(bytesOf(a.output)).toEqual(bytesOf(b.output));
  });
});
