import { z } from "@erp4/sdk";
import { encodePng } from "@erp4/sdk/png";
import { runJob } from "@erp4/sdk/testing";
import { expect, test } from "vitest";
import { pixelBusGame } from "../../module.ts";
import { skinDelivery } from "../../src/server/export/asset-delivery.ts";
import { validateSkinImage } from "../../src/server/skin/content.ts";
import { HOME_COMPOSITION, HOME_FOCUS_SAMPLES } from "../../src/server/skin/home-composition.ts";
import { homeImageFocus } from "../../src/server/skin/home-focus.ts";

const type = "pixel_bus.home_image_focus";
const attrs = {
  production_usage: "production",
  target_slot: "home.illustration",
  usage: "首页插画",
  theme: "湖畔",
  width: 128,
  height: 256,
  frame_width: 128,
  frames: 1,
  alpha: false,
};
const source = {
  item_id: "lake",
  product: "skin_image",
  media_type: "image/png",
  content: encodePng({ width: 128, height: 256, data: new Uint8Array(128 * 256 * 4).fill(255) }),
  attributes: attrs,
};
const params = { derived_from_skin: ["lake"], left: 17, top: 45, right: 111, bottom: 176 };
const run = (patch: Record<string, unknown> = {}, attributes = {}) =>
  runJob(
    pixelBusGame,
    type,
    { ...params, ...patch },
    { inputs: { derived_from_skin: [{ ...source, attributes: { ...attrs, ...attributes } }] } },
  );

test("focus keeps original pixels and the asset pack carries two normalized anchors", async () => {
  const result = await run();
  const item = result.output?.items[0];
  if (!item) throw Error("missing focused item");
  expect(result.submitted).toEqual([]);
  expect(item.content.bytes).toEqual(source.content);
  expect(item.attributes).toMatchObject({
    theme: "湖畔",
    usage: "首页插画",
    anchor_names: ["focus_min", "focus_max"],
  });
  const mapped = skinDelivery(
    {
      ...source,
      attributes: { ...attrs, ...item.attributes },
      title: "lake",
      grade: "",
      media: { sample_frames: null },
    },
    { slot_id: "s", name: "home.illustration", target: "home.illustration", part: null, variant: 1, spec: null },
  );
  expect(mapped).toMatchObject({
    blocks: {
      anchors: [
        { name: "focus_min", x: 0.1328, y: 0.1758 },
        { name: "focus_max", x: 0.8672, y: 0.6875 },
      ],
    },
  });
  const next = await run({ top: 0 }, item.attributes);
  expect(next.output?.items[0]?.attributes.anchors).toEqual(["focus_min@0.1328,0", "focus_max@0.8672,0.6875"]);
});
test("focus rejects malformed, inverted or off-image rectangles and non-home images", async () => {
  for (const patch of [
    { top: -1 },
    { top: 1.2 },
    { left: 111 },
    { bottom: 44 },
    { derived_from_skin: [] },
    { derived_from_skin: ["lake", "lake"] },
  ])
    await expect(run(patch)).rejects.toThrow();
  for (const attr of [
    { target_slot: "study.icon" },
    { frames: 2 },
    { alpha: true },
    { layers: ["detail"] },
    { anchors: ["other@0,0"] },
  ])
    await expect(run({}, attr)).rejects.toMatchObject({ code: "PIXEL_BUS_HOME_FOCUS_INVALID" });
  await expect(run({ bottom: 257 })).rejects.toMatchObject({ code: "PIXEL_BUS_HOME_FOCUS_INVALID" });
});

test("import rejects a partial, reversed or subpixel home frame before allocation", () => {
  for (const anchors of [
    ["focus_min@0.2,0.1"],
    ["focus_max@0.7,0.7", "focus_min@0,0"],
    ["focus_min@0.5,0.5", "focus_max@0.5001,1"],
    ["focus_min@0.2,0.6", "focus_max@0.8,0.4"],
  ])
    expect(validateSkinImage(source.content, { ...attrs, anchors }).join(" ")).toContain("主体框");
  expect(validateSkinImage(source.content, { ...attrs, anchors: ["focus_min@0,0", "focus_max@1,1"] })).toEqual([]);
});

test("home focus declaration uses the shared guide and all visible-stage samples", () => {
  const schema = z.toJSONSchema(homeImageFocus.params, { io: "input" });
  const view = z.object({
    title: z.string(),
    width: z.number().positive(),
    height: z.number().positive(),
    top: z.number().nonnegative(),
    bottom: z.number().positive(),
  });
  const rectangle = z.tuple([z.number(), z.number(), z.number(), z.number()]);
  const metadata = z
    .object({
      generateType: z.literal("pixel_bus.home_image_generate"),
      guide: rectangle,
      initial: rectangle,
      samples: z.array(view).length(22),
      views: z.array(view).length(4),
    })
    .parse(z.object({ "x-image-focus": z.unknown() }).parse(schema.properties?.left)["x-image-focus"]);
  expect(metadata.guide).toEqual(HOME_COMPOSITION.guide);
  expect(metadata.initial).toEqual(HOME_COMPOSITION.initial);
  expect(metadata.samples).toEqual(HOME_FOCUS_SAMPLES);
  const [l, t, r, b] = metadata.guide,
    [outerL, outerT, outerR, outerB] = metadata.initial;
  expect(outerL).toBeLessThan(l);
  expect(outerT).toBeLessThan(t);
  expect(outerR).toBeGreaterThan(r);
  expect(outerB).toBeGreaterThan(b);
  expect(new Set(metadata.samples.map((s) => s.title)).size).toBe(22);
  for (const sample of metadata.samples) {
    expect(sample.top).toBeLessThan(sample.bottom);
    expect(sample.bottom).toBeLessThan(sample.height);
  }
  for (const [index, id] of ["web-short", "ios-12-standard", "android-tall", "tablet"].entries()) {
    const found = metadata.samples.find((s) => s.title === id);
    if (!found) throw new Error(`Missing preview sample: ${id}`);
    const { title: _, ...sample } = found;
    expect(metadata.views[index]).toMatchObject(sample);
  }
});

test("focus uses the registered image role regardless of its display category", async () => {
  expect((await run({}, { usage: "旅行风景" })).output?.items).toHaveLength(1);
  await expect(run({}, { target_slot: "study.poster" })).rejects.toMatchObject({
    code: "PIXEL_BUS_HOME_FOCUS_INVALID",
  });
});
