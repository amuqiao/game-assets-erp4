import { encodePng } from "@erp4/sdk/png";
import { expect, test, vi } from "vitest";
import { checkRenderEnvironment, renderBound, renderOriginal } from "../../application/model-render.ts";

const image = `sha256:${"a".repeat(64)}`;
const frozen = {
  image_id: image,
  purpose: "preview" as const,
  model_sha256: "1".repeat(64),
  recipe_sha256: "2".repeat(64),
};
const signal = new AbortController().signal;
const recipe = {
  version: 1,
  purpose: "preview",
  projection: "orthographic",
  yaw_deg: 0,
  pitch_deg: 0,
  light: "daylight",
  width: 2,
  height: 1,
  transparent: true,
} as const;
const asBytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

test("only the admitted environment can run and commit the render", () => {
  const executor = { imageId: image, run: vi.fn() };
  expect(checkRenderEnvironment(executor, frozen, "preview")).toEqual(frozen);
  for (const changed of [undefined, { ...executor, imageId: `sha256:${"b".repeat(64)}` }]) {
    expect(() => checkRenderEnvironment(changed, frozen, "preview")).toThrow();
  }
  expect(() => checkRenderEnvironment(executor, frozen, "render")).toThrow();
  expect(() => checkRenderEnvironment(executor, undefined, "preview")).toThrow();
});

test("the output must be a complete PNG with the requested dimensions and alpha", async () => {
  const good = encodePng({ width: 2, height: 1, data: new Uint8Array([1, 2, 3, 255, 0, 0, 0, 0]) });
  const run = vi.fn(async () => good);
  const render = () => renderOriginal({ imageId: image, run }, new Uint8Array([1]), recipe, signal);
  expect((await render()).png).toEqual(good);
  expect(run).toHaveBeenCalledWith(image, new Uint8Array([1]), asBytes(recipe), signal);
  for (const invalid of [
    good.slice(0, -5),
    encodePng({ width: 2, height: 1, data: new Uint8Array(8) }),
    encodePng({ width: 2, height: 1, data: new Uint8Array(8).fill(255) }),
    new Uint8Array([...good, 1]),
    encodePng({ width: 1, height: 1, data: new Uint8Array(4) }),
  ]) {
    run.mockResolvedValueOnce(invalid);
    await expect(render()).rejects.toMatchObject({ code: "PRODUCTION_OUTPUT_INVALID" });
  }
});

test("changed inputs are rejected before the executor is invoked", async () => {
  const executor = { imageId: image, run: vi.fn() };
  const item = {
    item_id: "id",
    product: "model_asset",
    attributes: {},
    content: new Uint8Array(),
    media_type: "model/gltf-binary",
    sha256: frozen.model_sha256,
  };
  const plan = {
    ...item,
    product: "render_recipe",
    content: asBytes(recipe),
    media_type: "application/json",
    sha256: frozen.recipe_sha256,
  };
  for (const changed of [
    { ...frozen, model_sha256: "3".repeat(64) },
    { ...frozen, recipe_sha256: "4".repeat(64) },
  ]) {
    await expect(renderBound(executor, changed, "preview", item, plan, signal)).rejects.toMatchObject({
      code: "PRODUCTION_RENDER_FAILED",
      detail: "三维输入摘要与受理记录不一致",
    });
  }
  expect(executor.run).not.toHaveBeenCalled();
});
