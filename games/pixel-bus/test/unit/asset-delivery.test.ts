import type { DeliveryItem, DeliverySlot } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { audioDelivery, skinDelivery, uiDelivery } from "../../src/server/export/asset-delivery.ts";

const item = (
  attributes: Record<string, unknown>,
  media_type = "image/png",
  frames: number | null = null,
): DeliveryItem => ({
  item_id: "i1",
  product: "p",
  title: "t",
  attributes: attributes as DeliveryItem["attributes"],
  grade: "none",
  media_type,
  media: { sample_frames: frames },
});
const slot: DeliverySlot = { slot_id: "s1", name: "a", target: "a", part: null, variant: 1, spec: null };

const problems = (out: unknown) =>
  "problems" in (out as object) ? (out as { problems: { code: string }[] }).problems.map((p) => p.code) : [];

test("model metadata follows only the declared single image, product and slot", () => {
  const id = "10000000-0000-4000-8000-000000000001";
  const model_image = {
    product: "skin_image",
    slot: "a",
    item: id,
    model: id,
    bake: id,
    source: "a".repeat(64),
    sha256: "b".repeat(64),
    details: { theme: "forest" },
  };
  const binding = slot;
  const { product, slot: role, ...bake_output } = model_image;
  const image = {
    ...item({ target_slot: "a", frames: 1, frame_width: 8, width: 8, height: 8 }),
    item_id: id,
    bake_output,
    product,
  };
  expect(skinDelivery(image, binding)).toMatchObject({ extensions: { "pixel-bus": { model_image } } });
  for (const change of [
    { item_id: "wrong" },
    { product: "audio" },
    { attributes: { ...image.attributes, target_slot: role + "x" } },
    { attributes: { ...image.attributes, frames: 2 } },
  ])
    expect(problems(skinDelivery({ ...image, ...change }, binding))).toEqual(["MODEL_IMAGE_MISMATCH"]);
  expect(problems(skinDelivery(image, { ...binding, target: "b" }))).toEqual(["MODEL_IMAGE_MISMATCH"]);
});

describe("skinDelivery", () => {
  test("classification stays out of the delivery contract", () => {
    const attrs = { frames: 1, frame_width: 8, width: 8, height: 8 };
    expect(skinDelivery(item({ ...attrs, usage: "首页插画", theme: "果园" }), slot)).toEqual(
      skinDelivery(item(attrs), slot),
    );
  });

  test("a strip becomes a one-row grid and its layers get the composite order", () => {
    const out = skinDelivery(
      item({
        frames: 3,
        frame_width: 10,
        width: 30,
        height: 30,
        layers: ["shade", "detail", "highlight"],
        anchors: ["door@0.5,1"],
        channel: "body",
      }),
      slot,
    );
    if ("problems" in out) throw new Error(JSON.stringify(out));
    expect(out.blocks).toMatchObject({
      grid: { frame_width: 10, frame_height: 10, columns: 3, rows: 1, frames: 3 },
      anchors: [{ name: "door", x: 0.5, y: 1 }],
    });
    const layers = (out.blocks as { layers: { name: string; row: number; blend: string }[] }).layers;
    expect(layers.map((l) => l.name)).toEqual(["shade", "highlight", "detail"]);
    expect(layers.find((l) => l.name === "detail")?.row).toBe(1);
    expect(out.extensions).toEqual({ "pixel-bus": { channel: "body" } });
  });

  test("missing attributes, a height not divisible by the layers and non-PNG are problems", () => {
    expect(problems(skinDelivery(item({ frames: 1 }), slot))).toEqual([
      "ATTRIBUTE_MISSING",
      "ATTRIBUTE_MISSING",
      "ATTRIBUTE_MISSING",
    ]);
    expect(
      problems(
        skinDelivery(
          item({ frames: 1, frame_width: 4, width: 4, height: 10, layers: ["shade", "detail", "highlight"] }),
          slot,
        ),
      ),
    ).toEqual(["GRID_INDIVISIBLE"]);
    expect(problems(skinDelivery(item({}, "image/jpeg"), slot))).toEqual(["NOT_PNG"]);
  });
});

describe("uiDelivery", () => {
  test("slice margins become the nine_slice block", () => {
    const out = uiDelivery(
      item({
        frames: 1,
        frame_width: 8,
        width: 8,
        height: 8,
        slice_top: 1,
        slice_right: 2,
        slice_bottom: 3,
        slice_left: 4,
      }),
      slot,
    );
    if ("problems" in out) throw new Error(JSON.stringify(out));
    expect(out.blocks).toMatchObject({ nine_slice: { left: 4, top: 1, right: 2, bottom: 3 } });
  });
});

describe("audioDelivery", () => {
  const wav = {
    canonical: true,
    sample_rate: 48000,
    channels: 1,
    duration_ms: 1000,
    type: "SFX",
    loudness_lufs: -20,
    true_peak_db: -3,
  };
  test("a canonical WAV carries the header's frames; loopable covers the whole span", () => {
    const out = audioDelivery(item({ ...wav, loopable: true }, "audio/wav", 48000), slot);
    if ("problems" in out) throw new Error(JSON.stringify(out));
    expect(out.blocks).toMatchObject({ audio: { sample_frames: 48000, loop: { start_sample: 0, end_sample: 48000 } } });
  });
  test("a non-canonical file or an unread header is a problem", () => {
    expect(problems(audioDelivery(item({ ...wav, canonical: false }, "audio/wav", 1), slot))).toEqual([
      "NOT_CANONICAL",
    ]);
    expect(problems(audioDelivery(item(wav, "audio/wav", null), slot))).toEqual(["MEDIA_UNREADABLE"]);
  });
});

test("palette faces carry a version on primary gameplay images only", () => {
  const source = item({ frames: 2, frame_width: 10, width: 20, height: 10 });
  for (const target of ["car.body", "bead.body", "art.cell"]) {
    expect(skinDelivery(source, { ...slot, target })).toMatchObject({
      extensions: { "pixel-bus": { palette_face: "pixel-bus.palette-face@1" } },
    });
  }
  expect(skinDelivery(source, { ...slot, target: "car.body", part: "door" })).toMatchObject({ extensions: {} });
});
