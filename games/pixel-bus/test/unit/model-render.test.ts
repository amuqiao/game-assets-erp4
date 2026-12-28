import { jsonSchemaOf } from "@erp4/sdk";
import { encodePng } from "@erp4/sdk/png";
import { createFakeContext } from "@erp4/sdk/testing";
import { expect, test, vi } from "vitest";
import { pixelBusGame } from "../../module.ts";
import { modelSkin, modelSkinJob } from "../../src/server/model-render.ts";
import { skinImage } from "../../src/server/skin/index.ts";

const imageId = `sha256:${"a".repeat(64)}`;
const png = encodePng({ width: 4, height: 3, data: new Uint8Array(4 * 3 * 4).fill(255) });
const rendered = { png, image_id: imageId, width: 4, height: 3 };
const params = {
  production_usage: "production" as const,
  target_slot: "home.bus",
  model: "model-1",
  render_id: "10000000-0000-4000-8000-000000000001",
};
test("one model product owns its renders and only a model source is attached to skins", () => {
  expect(pixelBusGame.products.map((x) => x.id)).toContain("model_asset");
  expect(pixelBusGame.products.map((x) => x.id)).not.toContain("model_preview");
  expect(pixelBusGame.products.map((x) => x.id)).not.toContain("render_recipe");
  expect(pixelBusGame.jobs).toContain(modelSkinJob);
  expect(modelSkinJob).toMatchObject({ inputs: ["model"], model_render_source: true, max_items: 1 });
  expect(jsonSchemaOf(modelSkinJob.params, "input").required).toEqual(expect.arrayContaining(["model", "render_id"]));
  expect(skinImage.sources?.find((x) => x.role === "model")).toMatchObject({
    required: false,
    required_on_restore: true,
    production_only: true,
  });
  expect(skinImage.sources?.some((x) => x.role === "recipe")).toBe(false);
});
test("registering a skin reuses the exact PNG and records render identity", async () => {
  const readModelRender = vi.fn(async () => rendered);
  const output = await modelSkin(createFakeContext({ params, readModelRender }), params);
  expect(readModelRender).toHaveBeenCalledOnce();
  expect(output.items[0]).toMatchObject({
    attributes: {
      production_usage: "production",
      target_slot: "home.bus",
      frames: 1,
      frame_width: 4,
      render_id: params.render_id,
      render_image_id: imageId,
    },
    content: { bytes: png, media_type: "image/png" },
  });
  const item = output.items[0];
  if (!item) throw new Error("missing output");
  expect(skinImage.validate_content?.(item.content.bytes, item.attributes)).toEqual([]);
});
test("model render classification is optional and does not change render identity or bytes", async () => {
  const p = { ...params, usage: "首页插画", theme: "果园" };
  const output = await modelSkin(createFakeContext({ params: p, readModelRender: async () => rendered }), p);
  const item = output.items[0];
  expect(item?.attributes).toMatchObject({
    usage: p.usage,
    theme: p.theme,
    render_id: params.render_id,
    render_image_id: imageId,
  });
  expect(item?.content.bytes).toEqual(png);
  expect(modelSkinJob.params.safeParse(p).success).toBe(true);
  expect(modelSkinJob.params.safeParse({ ...p, usage: "" }).success).toBe(false);
  expect(modelSkinJob.params.safeParse({ ...p, theme: "自".repeat(81) }).success).toBe(false);
});
test("normal tint slot validation still rejects a colored render", async () => {
  const data = new Uint8Array(4 * 3 * 4);
  for (let i = 0; i < data.length; i += 4) data.set([230, 70, 30, 255], i);
  const p = { ...params, production_usage: "production" as const, target_slot: "car.body" };
  const output = await modelSkin(
    createFakeContext({
      params: p,
      readModelRender: async () => ({ ...rendered, png: encodePng({ width: 4, height: 3, data }) }),
    }),
    p,
  );
  const item = output.items[0];
  if (!item) throw new Error("missing output");
  expect(skinImage.validate_content?.(item.content.bytes, item.attributes)?.length).toBeGreaterThan(0);
});
test("missing capability and a rejected source are reported", async () => {
  await expect(modelSkin(createFakeContext({ params }), params)).rejects.toThrow(/readModelRender/);
  const failure = new Error("render disappeared");
  await expect(
    modelSkin(
      createFakeContext({
        params,
        readModelRender: async () => {
          throw failure;
        },
      }),
      params,
    ),
  ).rejects.toBe(failure);
});
