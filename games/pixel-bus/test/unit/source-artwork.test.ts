import { createHash } from "node:crypto";
import { type Evidence, ReportDocumentSchema } from "@erp4/sdk";
import { encodePng } from "@erp4/sdk/png";
import { type ChildCall, runJob, type TestInputItem } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { pixelBusGame } from "../../module.ts";
import { drawIngredients } from "../../src/server/card/draw.ts";
import { sourceArtwork } from "../../src/server/products/source-artwork.ts";
import { encodeStyle, STYLE_MEDIA_TYPE } from "../../src/server/style/content.ts";
import { SourceArtworkGenerateParams } from "../../src/server/style/source-artwork.ts";
import { PIXEL_CONCEPT } from "./support/plans.ts";

const png = encodePng({ width: 7, height: 5, data: new Uint8Array(7 * 5 * 4).fill(200) });
const evidence: Evidence = { id: "ev-source", media_type: "image/png", content: png };
const reportOf = (bytes: Uint8Array) => ReportDocumentSchema.parse(JSON.parse(new TextDecoder().decode(bytes)));
const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const type = "pixel_bus.source_artwork_generate";

function run(params: Record<string, unknown>, inputs: Record<string, TestInputItem[]> = {}) {
  const calls: ChildCall[] = [];
  return {
    calls,
    done: runJob(pixelBusGame, type, params, {
      inputs,
      stubs: {
        "images.generate": (call) => {
          calls.push(call);
          return { result: { evidence_id: evidence.id, model: "fake-flat" }, evidence: [evidence] };
        },
      },
    }),
  };
}

describe("source artwork", () => {
  test("is an independently reviewed, importable PNG product with measured pixel dimensions", () => {
    expect(sourceArtwork.id).toBe("source_artwork");
    expect(sourceArtwork.review_required).toBe(true);
    expect(sourceArtwork.importable).toBe(true);
    expect(sourceArtwork.validate_content?.(png, { name: "test" })).toEqual([]);
    expect(sourceArtwork.measure_content?.(png)).toEqual({ width: 7, height: 5 });
    expect(sourceArtwork.validate_content?.(new Uint8Array([0, 1]), { name: "test" })).not.toEqual([]);
  });

  test("keeps the generated original and actual prompt without imposing a game grid or palette", async () => {
    const { calls, done } = run({ name: "放风筝的柴犬", prompt: "A Shiba Inu flies a red kite.", size: "1536x1024" });
    const { output } = await done;
    expect(calls).toHaveLength(1);
    expect(calls[0]?.params).toMatchObject({ prompt: "A Shiba Inu flies a red kite.", size: "1536x1024" });
    expect(calls[0]?.params).not.toHaveProperty("colors");
    expect(output?.items).toHaveLength(1);
    expect(output?.items[0]?.content.bytes).toEqual(png);
    const report = JSON.stringify(reportOf(output?.items[0]?.report?.bytes ?? new Uint8Array()));
    expect(report).toContain("A Shiba Inu flies a red kite.");
    expect(report).toContain("fake-flat");
    expect(report).toContain(evidence.id);
  });

  test("can reuse a creative card and color hint without a new text-model call", async () => {
    const card: TestInputItem = {
      item_id: "card-1",
      product: "creative_card",
      attributes: {},
      content: new TextEncoder().encode(
        JSON.stringify({
          ingredients: drawIngredients(5, { subject: "fox", strategy: "free" }),
          concept: PIXEL_CONCEPT,
          model: "fake-schema",
        }),
      ),
      media_type: "application/json",
    };
    const { calls, done } = run(
      { name: "狐狸冲浪", creative_card: card.item_id, color_hint: 28 },
      { creative_card: [card] },
    );
    const { output } = await done;
    expect(calls.map((call) => call.type)).toEqual(["images.generate"]);
    expect(calls[0]?.params.prompt).toContain(PIXEL_CONCEPT.concept);
    expect(calls[0]?.params.prompt).toContain("28");
    expect(output?.items[0]?.content.bytes).toEqual(png);
    expect(JSON.stringify(reportOf(output?.items[0]?.report?.bytes ?? new Uint8Array()))).toContain(card.item_id);
  });

  test("reuses style and specified-reference ordering with the existing image service", async () => {
    const style: TestInputItem = {
      item_id: "style-1",
      product: "style",
      attributes: { name: "剪纸", label: "v1" },
      content: encodeStyle({ description: "剪纸", prompt_prefix: "layered paper art", forbidden: "tiny texture" }),
      media_type: STYLE_MEDIA_TYPE,
    };
    const ref: TestInputItem = {
      item_id: "ref-1",
      product: "reference_image",
      attributes: { name: "狐狸" },
      content: png,
      media_type: "image/png",
    };
    const { calls, done } = run(
      { name: "狐狸", prompt: "a fox", style: style.item_id, derived_from_reference: [ref.item_id] },
      { style: [style], "style.references": [ref], derived_from_reference: [ref] },
    );
    await done;
    expect(calls[0]?.params).toMatchObject({ references: [{ sha256: digest(png) }] });
    expect(calls[0]?.params.prompt).toContain("layered paper art");
    expect(calls[0]?.params.prompt).toContain("tiny texture");
  });

  test("requires a prompt or creative card and refuses game-size inputs before spending", () => {
    expect(SourceArtworkGenerateParams.safeParse({ name: "空画作" }).success).toBe(false);
    expect(SourceArtworkGenerateParams.safeParse({ name: "坏尺寸", prompt: "cat", size: "s38x52" }).success).toBe(
      false,
    );
    expect(SourceArtworkGenerateParams.safeParse({ name: "自由创作", prompt: "cat", color_hint: 1 }).success).toBe(
      true,
    );
  });

  test("does not produce a source item when image generation fails", async () => {
    await expect(
      runJob(
        pixelBusGame,
        type,
        { name: "猫", prompt: "a cat" },
        {
          stubs: { "images.generate": () => ({ failed: "IMAGE_PROVIDER_UNAVAILABLE", retryable: true }) },
        },
      ),
    ).rejects.toMatchObject({ code: "PIXEL_BUS_NO_CANDIDATE" });
  });
});
