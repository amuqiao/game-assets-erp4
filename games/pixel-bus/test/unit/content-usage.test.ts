import type { DeliveryItem, DeliverySlot, InputItem } from "@erp4/sdk";
import { encodePng } from "@erp4/sdk/png";
import { runJob } from "@erp4/sdk/testing";
import { expect, test } from "vitest";
import { pixelBusGame } from "../../module.ts";
import { contentUsage } from "../../src/server/content-usage.ts";
import { audioDelivery, skinDelivery, uiDelivery } from "../../src/server/export/asset-delivery.ts";
import { SKIN_SLOT_SPEC, skinShapeConditions, UI_SLOT_SPEC } from "../../src/server/skin/slot-spec.ts";
import type { Usage } from "../../src/server/usage.ts";

const source = (usage: Usage | undefined, product = "reference_image") => ({
  item_id: "source",
  product,
  attributes: usage === undefined ? {} : { production_usage: usage },
});
test("derived content inherits restricted purposes and refuses relabelling or unknown source purposes", () => {
  for (const usage of ["production", "experiment", "benchmark"] as const) {
    expect(contentUsage(undefined, [source(usage)])).toBe(usage);
    expect(contentUsage(usage, [source(usage), source("production")])).toBe(usage);
  }
  for (const usage of ["experiment", "benchmark"] as const) {
    expect(() => contentUsage("production", [source(usage)])).toThrow(/PIXEL_BUS_USAGE_NOT_ALLOWED/);
    expect(
      contentUsage("experiment", [{ item_id: "a", product: "source_artwork", attributes: { usage: "experiment" } }]),
    ).toBe("experiment");
  }
  expect(() => contentUsage(undefined, [source("experiment"), source("benchmark")])).toThrow(
    /PIXEL_BUS_USAGE_NOT_ALLOWED/,
  );
  expect(() => contentUsage("production", [source(undefined)])).toThrow(/PIXEL_BUS_USAGE_NOT_ALLOWED/);
  expect(contentUsage("production", [source(undefined, "creative_card")])).toBe("production");
});

test("image and audio exports refuse experimental, benchmark and unclassified materials", () => {
  const slot: DeliverySlot = { slot_id: "s", name: "a", target: "a", part: null, variant: 1, spec: null };
  for (const usage of ["experiment", "benchmark", undefined] as const) {
    const item = {
      item_id: "i",
      product: "skin_image",
      title: "a",
      grade: "",
      media_type: "image/png",
      media: { sample_frames: null },
      attributes: source(usage).attributes,
    } as DeliveryItem;
    for (const mapping of [skinDelivery, uiDelivery, audioDelivery])
      expect(mapping(item, slot)).toMatchObject({ problems: [{ code: "CONTENT_USAGE_NOT_PRODUCTION" }] });
  }
  const spec = { frame_width: 1, frame_height: 1, frames: 1, alpha: false };
  expect(SKIN_SLOT_SPEC.conditions(SKIN_SLOT_SPEC.schema.parse(spec))).toContainEqual({
    attribute: "production_usage",
    op: "EQ",
    value: "production",
  });
  expect(skinShapeConditions(spec).some((c) => c.attribute === "production_usage")).toBe(false);
  expect(
    UI_SLOT_SPEC.conditions(
      UI_SLOT_SPEC.schema.parse({ width: 1, height: 1, alpha: false, slice: { left: 0, top: 0, right: 0, bottom: 0 } }),
    ),
  ).toContainEqual({ attribute: "production_usage", op: "EQ", value: "production" });
});

test("home framing keeps independent category and source purpose without changing pixels", async () => {
  const content = encodePng({ width: 8, height: 8, data: new Uint8Array(8 * 8 * 4).fill(255) });
  const input: InputItem = {
    ...source("benchmark", "skin_image"),
    sha256: "a".repeat(64),
    media_type: "image/png",
    content,
    attributes: {
      production_usage: "benchmark",
      target_slot: "home.illustration",
      usage: "自己的分类",
      width: 8,
      height: 8,
      frame_width: 8,
      frames: 1,
      alpha: false,
    },
  };
  const params = { derived_from_skin: [input.item_id], left: 1, top: 1, right: 7, bottom: 7 };
  const options = { inputs: { derived_from_skin: [input] } };
  const result = await runJob(pixelBusGame, "pixel_bus.home_image_focus", params, options);
  expect(result.output?.items[0]?.attributes).toMatchObject({ usage: "自己的分类", production_usage: "benchmark" });
  expect(result.output?.items[0]?.content.bytes).toEqual(content);
  await expect(
    runJob(pixelBusGame, "pixel_bus.home_image_focus", { ...params, production_usage: "production" }, options),
  ).rejects.toMatchObject({ code: "PIXEL_BUS_USAGE_NOT_ALLOWED" });
});

test("reference generation refuses a restricted input before any paid child is submitted", async () => {
  const content = encodePng({ width: 2, height: 2, data: new Uint8Array(16).fill(255) });
  let purchases = 0;
  await expect(
    runJob(
      pixelBusGame,
      "pixel_bus.reference_image_generate",
      {
        name: "测试",
        prompt: "a cloud",
        production_usage: "production",
        derived_from_reference: ["source"],
      },
      {
        inputs: { derived_from_reference: [{ ...source("benchmark"), media_type: "image/png", content }] },
        stubs: {
          "images.generate": () => {
            purchases++;
            throw new Error("unexpected purchase");
          },
        },
      },
    ),
  ).rejects.toMatchObject({ code: "PIXEL_BUS_USAGE_NOT_ALLOWED" });
  expect(purchases).toBe(0);
});

test("only controlled production can bind derived content sources during import", () => {
  for (const product of pixelBusGame.products.filter((p) =>
    [
      "skin_image",
      "ui_image",
      "reference_image",
      "style",
      "asset_sheet",
      "audio",
      "procedural_motion",
      "vehicle_skin",
      "passenger_skin",
    ].includes(p.id),
  )) {
    expect(product.attributes.find((a) => a.name === "production_usage")).toMatchObject({
      required: ["reference_image", "style", "asset_sheet"].includes(product.id),
      source: "GIVEN",
    });
    for (const role of product.sources ?? []) expect(role.production_only, `${product.id}.${role.role}`).toBe(true);
  }
});
