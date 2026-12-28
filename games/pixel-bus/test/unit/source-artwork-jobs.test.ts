import { REPORT_MEDIA_TYPE, ReportDocumentSchema } from "@erp4/sdk";
import { encodePng } from "@erp4/sdk/png";
import { type ChildCall, runJob } from "@erp4/sdk/testing";
import { expect, test } from "vitest";
import { pixelBusGame } from "../../module.ts";
import { sourceArtwork } from "../../src/server/products/source-artwork.ts";
import { SourceArtworkFromEvidenceParams, SourceArtworkGenerateParams } from "../../src/server/source-artwork/jobs.ts";

const bytes = encodePng({ width: 11, height: 7, data: new Uint8Array(11 * 7 * 4).fill(255) });
const evidence = { id: "ev-source", media_type: "image/png", content: bytes };
const params = { name: "原图", prompt: "海湾边的冰淇淋小店，水彩插画，不用像素风", usage: "experiment" };

function generated(overrides: Record<string, unknown> = {}) {
  const calls: ChildCall[] = [];
  return {
    calls,
    done: runJob(
      pixelBusGame,
      "pixel_bus.source_artwork_generate",
      { ...params, ...overrides },
      {
        stubs: {
          "images.generate": (call) => {
            calls.push(call);
            return { result: { evidence_id: evidence.id, model: "fake-image" }, evidence: [evidence] };
          },
        },
      },
    ),
  };
}

test("free creation sends the user's exact prompt and supports non-level image dimensions", async () => {
  const { calls, done } = generated({ size: "832x1056" });
  const result = await done;
  expect(calls).toHaveLength(1);
  expect(calls[0]?.params).toMatchObject({ prompt: params.prompt, size: "832x1056" });
  expect(calls[0]?.params).not.toHaveProperty("references");
  const item = result.output?.items[0];
  expect(item?.content.bytes).toEqual(bytes);
  expect(item?.attributes).toMatchObject({ name: "原图", usage: "experiment" });
  const report = ReportDocumentSchema.parse(JSON.parse(new TextDecoder().decode(item?.report?.bytes)));
  expect(item?.report?.media_type).toBe(REPORT_MEDIA_TYPE);
  expect(JSON.stringify(report)).toContain(params.prompt);
  expect(JSON.stringify(report)).toContain(evidence.id);
});

test("collecting bought evidence preserves bytes and does not submit a paid child", async () => {
  const result = await runJob(
    pixelBusGame,
    "pixel_bus.source_artwork_from_evidence",
    {
      name: "已买原图",
      evidence: evidence.id,
      usage: "experiment",
    },
    { evidence: [evidence] },
  );
  expect(result.output?.items[0]?.content.bytes).toEqual(bytes);
  expect(result.output?.items[0]?.attributes).toMatchObject({ name: "已买原图", usage: "experiment" });
  expect(result.submitted).toEqual([]);
  expect(new TextDecoder().decode(result.output?.items[0]?.report?.bytes)).toContain(evidence.id);
});

test("expired evidence cannot create an empty or substituted artwork", async () => {
  await expect(
    runJob(pixelBusGame, "pixel_bus.source_artwork_from_evidence", {
      name: "过期图",
      evidence: "expired",
      usage: "experiment",
    }),
  ).rejects.toMatchObject({ code: "EVIDENCE_EXPIRED" });
});

test("failed generation reports the purchase failure without writing a product", async () => {
  await expect(
    runJob(pixelBusGame, "pixel_bus.source_artwork_generate", params, {
      stubs: { "images.generate": () => ({ failed: "IMAGE_PROVIDER_UNAVAILABLE", retryable: true }) },
    }),
  ).rejects.toMatchObject({ code: "PIXEL_BUS_NO_CANDIDATE" });
});

test("new artwork production requires an explicit use and imported artwork has no implicit production use", () => {
  expect(SourceArtworkGenerateParams.safeParse({ name: "x", prompt: "x" }).success).toBe(false);
  expect(
    SourceArtworkFromEvidenceParams.safeParse({ name: "不可提权", evidence: evidence.id, usage: "production" }).success,
  ).toBe(false);
  expect(SourceArtworkFromEvidenceParams.safeParse({ name: "x", evidence: "x" }).success).toBe(false);
  expect(sourceArtwork.attributes.find((attribute) => attribute.name === "usage")).toMatchObject({ required: false });
  expect(SourceArtworkGenerateParams.safeParse({ ...params, size: "38x52", colors: 16 }).success).toBe(false);
});

test("a benchmark reference cannot become a formal source artwork", async () => {
  await expect(
    runJob(
      pixelBusGame,
      "pixel_bus.source_artwork_generate",
      {
        ...params,
        usage: "production",
        derived_from_reference: ["ref-1"],
      },
      {
        inputs: {
          derived_from_reference: [
            {
              item_id: "ref-1",
              product: "reference_image",
              attributes: { name: "竞品", width: 11, height: 7, production_usage: "benchmark" },
              content: bytes,
              media_type: "image/png",
            },
          ],
        },
      },
    ),
  ).rejects.toMatchObject({ code: "PIXEL_BUS_USAGE_NOT_ALLOWED" });
});

test("large original images keep their dimensions without a reference-image limit", async () => {
  const original = encodePng({
    width: 2304,
    height: 1024,
    max_dimension: 4096,
    data: new Uint8Array(2304 * 1024 * 4).fill(200),
  });
  const result = await runJob(
    pixelBusGame,
    "pixel_bus.source_artwork_generate",
    { ...params, size: "2304x1024" },
    {
      stubs: {
        "images.generate": () => ({
          result: { evidence_id: evidence.id, model: "fake-image" },
          evidence: [{ ...evidence, content: original }],
        }),
      },
    },
  );
  expect(result.output?.items[0]?.content.bytes).toEqual(original);
});
