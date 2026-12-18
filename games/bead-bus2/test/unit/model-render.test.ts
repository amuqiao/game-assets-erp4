import { jsonSchemaOf } from "@erp4/sdk";
import { decodePng, encodePng } from "@erp4/sdk/png";
import { createFakeContext } from "@erp4/sdk/testing";
import { describe, expect, test, vi } from "vitest";
import { beadBus2Game } from "../../module.ts";
import {
  modelPreview,
  modelPreviewJob,
  modelRenderJob,
  previewModel,
  renderModelSkin,
} from "../../src/server/model-render.ts";
import { skinImage } from "../../src/server/skin/index.ts";

const imageId = `sha256:${"a".repeat(64)}`;
const png = encodePng({ width: 4, height: 3, data: new Uint8Array(4 * 3 * 4).fill(255) });
const rendered = { png, image_id: imageId, width: 4, height: 3 };
const previewParams = { name: "斜侧面", model: "model-1", recipe: "recipe-1" };
const skinParams = { target_slot: "home.bus", model: "model-1", recipe: "recipe-1" };

describe("model rendering declarations", () => {
  test("registers preview and production jobs with required model and recipe bindings", () => {
    expect(beadBus2Game.products).toContain(modelPreview);
    for (const [job, purpose] of [
      [modelPreviewJob, "preview"],
      [modelRenderJob, "render"],
    ] as const) {
      expect(beadBus2Game.jobs).toContain(job);
      expect(job).toMatchObject({
        kind: "PRODUCTION",
        execution: "LEAF",
        model_render: purpose,
        inputs: ["model", "recipe"],
        max_items: 1,
      });
      const schema = jsonSchemaOf(job.params, "input");
      expect(schema.required).toEqual(expect.arrayContaining(["model", "recipe"]));
      expect(job.params.safeParse({ model: "m" }).success).toBe(false);
      expect(job.params.safeParse({ recipe: "r" }).success).toBe(false);
    }
    expect(modelPreview.delivery).toBeUndefined();
    expect(modelPreviewJob).toMatchObject({ model_render_max_dimension: 4096 });
    expect(modelRenderJob).toMatchObject({ model_render_max_dimension: 2048 });
    expect(modelPreview.sources).toEqual([
      {
        role: "model",
        title: "三维模型",
        product: "model_asset",
        required: true,
        required_on_restore: true,
        production_only: true,
      },
      {
        role: "recipe",
        title: "渲染配方",
        product: "render_recipe",
        required: true,
        required_on_restore: true,
        production_only: true,
      },
    ]);
    for (const source of skinImage.sources?.filter((s) => ["model", "recipe"].includes(s.role)) ?? []) {
      expect(source).toMatchObject({ required: false, required_on_restore: true, production_only: true });
    }
    expect(skinImage.sources?.filter((s) => ["model", "recipe"].includes(s.role))).toHaveLength(2);
  });

  test("preview validates PNG and the service-written environment identity", () => {
    expect(modelPreview.validate_content?.(png, { render_image_id: imageId })).toEqual([]);
    expect(modelPreview.validate_content?.(png, {})?.length).toBeGreaterThan(0);
    expect(modelPreview.validate_content?.(png, { render_image_id: "latest" })?.length).toBeGreaterThan(0);
    expect(
      modelPreview.validate_content?.(new Uint8Array([1, 2]), { render_image_id: imageId })?.length,
    ).toBeGreaterThan(0);
    expect(modelPreview.measure_content?.(png)).toEqual({ width: 4, height: 3, alpha: false });
    expect(modelPreview.attributes.find((a) => a.name === "render_image_id")).toMatchObject({
      source: "PRODUCED",
      required: false,
    });
  });
});

describe("model rendering execution", () => {
  test("preview preserves returned PNG and records renderer identity", async () => {
    const renderModel = vi.fn().mockResolvedValue(rendered);
    const ctx = { ...createFakeContext({ params: previewParams }), renderModel };
    const result = await previewModel(ctx, previewParams);
    expect(renderModel).toHaveBeenCalledOnce();
    expect(result.items).toEqual([
      {
        attributes: { name: "斜侧面", render_image_id: imageId },
        content: { bytes: png, media_type: "image/png" },
      },
    ]);
  });

  test("formal render uses one frame and retains normal skin validation", async () => {
    const result = await renderModelSkin(
      { ...createFakeContext({ params: skinParams }), renderModel: async () => rendered },
      skinParams,
    );
    expect(result.items[0]).toMatchObject({
      attributes: {
        target_slot: "home.bus",
        frames: 1,
        frame_width: 4,
        render_image_id: imageId,
      },
      content: { media_type: "image/png" },
    });
    const item = result.items[0];
    expect(item).toBeDefined();
    if (!item) throw new Error("missing output");
    expect(skinImage.validate_content?.(item.content.bytes, item.attributes)).toEqual([]);
    expect(decodePng(item.content.bytes)).toMatchObject({ width: 4, height: 3 });
  });

  test("rejects a colored formal render for a tint-only slot", async () => {
    const bad = { ...skinParams, target_slot: "car.body" };
    const data = new Uint8Array(4 * 3 * 4);
    for (let i = 0; i < data.length; i += 4) data.set([230, 70, 30, 255], i);
    const color = encodePng({ width: 4, height: 3, data });
    const result = await renderModelSkin(
      { ...createFakeContext({ params: bad }), renderModel: async () => ({ ...rendered, png: color }) },
      bad,
    );
    const item = result.items[0];
    if (!item) throw new Error("missing output");
    expect(skinImage.validate_content?.(item.content.bytes, item.attributes)?.length).toBeGreaterThan(0);
  });

  test("refuses unbound rendering and propagates renderer failures", async () => {
    await expect(previewModel(createFakeContext({ params: previewParams }), previewParams)).rejects.toThrow(
      /renderModel/,
    );
    const failure = new Error("renderer canceled");
    const ctx = {
      ...createFakeContext({ params: previewParams }),
      renderModel: async () => {
        throw failure;
      },
    };
    await expect(previewModel(ctx, previewParams)).rejects.toBe(failure);
  });
});
