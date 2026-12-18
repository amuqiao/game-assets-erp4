import type { ModelRender } from "@erp4/mod-items";
import { sha256Hex, type Tx } from "@erp4/platform";
import { encodePng } from "@erp4/sdk/png";
import { expect, test, vi } from "vitest";
import {
  bindModelRender,
  checkRenderEnvironment,
  freezeRender,
  readModelRender,
  renderBound,
  renderOriginal,
} from "../../application/model-render.ts";
import type { ProductionDeps } from "../../application/ports.ts";

const image = `sha256:${"a".repeat(64)}`;
const signal = new AbortController().signal;
const recipe = {
  version: 1,
  purpose: "PREVIEW",
  projection: "ORTHOGRAPHIC",
  yaw_deg: 0,
  pitch_deg: 0,
  light: "DAYLIGHT",
  pixel_width: 2,
  pixel_height: 1,
  transparent: true,
} as const;
const frozen = { image_id: image, model_sha256: "1".repeat(64), recipe };
const asBytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

test("only the admitted environment can run and commit the render", () => {
  const executor = { imageId: image, run: vi.fn() };
  expect(checkRenderEnvironment(executor, frozen)).toEqual(frozen);
  for (const changed of [undefined, { ...executor, imageId: `sha256:${"b".repeat(64)}` }]) {
    expect(() => checkRenderEnvironment(changed, frozen)).toThrow();
  }
  expect(() => checkRenderEnvironment(executor, { ...frozen, image_id: "bad" })).toThrow();
  expect(() => checkRenderEnvironment(executor, undefined)).toThrow();
});

test("the output must be a complete PNG with the requested dimensions and alpha", async () => {
  const good = encodePng({ width: 2, height: 1, data: new Uint8Array([1, 2, 3, 255, 0, 0, 0, 0]) });
  const run = vi.fn(async () => good);
  const render = () => renderOriginal({ imageId: image, run }, new Uint8Array([1]), recipe, signal);
  expect((await render()).png).toEqual(good);
  expect(run).toHaveBeenCalledWith(
    image,
    new Uint8Array([1]),
    asBytes({
      version: 1,
      purpose: "preview",
      projection: "orthographic",
      yaw_deg: 0,
      pitch_deg: 0,
      light: "daylight",
      width: 2,
      height: 1,
      transparent: true,
    }),
    signal,
  );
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
  await expect(renderBound(executor, { ...frozen, model_sha256: "3".repeat(64) }, item, signal)).rejects.toMatchObject({
    code: "PRODUCTION_RENDER_FAILED",
    detail: "三维输入摘要与受理记录不一致",
  });
  expect(executor.run).not.toHaveBeenCalled();
});

test("admission freezes exact recipe and rejects missing environment or formal oversize", () => {
  const executor = { imageId: image, run: vi.fn() };
  expect(freezeRender(executor, frozen.model_sha256, recipe)).toEqual(frozen);
  expect(() => freezeRender(undefined, frozen.model_sha256, recipe)).toThrow(/Blender/);
  expect(() =>
    freezeRender(executor, frozen.model_sha256, { ...recipe, purpose: "RENDER", pixel_width: 2049 }),
  ).toThrow();
  expect(freezeRender(executor, frozen.model_sha256, { ...recipe, pixel_width: 4096 }).recipe.pixel_width).toBe(4096);
});
function renderSource() {
  const png = encodePng({ width: 2, height: 1, data: new Uint8Array([1, 2, 3, 255, 0, 0, 0, 0]) });
  const record: ModelRender = {
    id: "render",
    model_id: "model",
    name: "正式图",
    recipe: { ...recipe, purpose: "RENDER" },
    model_sha256: frozen.model_sha256,
    image_id: image,
    content: { sha256: sha256Hex(png), size_bytes: png.byteLength, media_type: "image/png" },
    created_at: "2026-12-18T00:00:00.000Z",
  };
  const items = {
    rendersByIds: vi.fn(async () => [record]),
    facts: vi.fn(async () => [{ id: "model", product_id: "model_asset", content: { sha256: frozen.model_sha256 } }]),
    readBlob: vi.fn(async () => png),
  };
  const tx = {} as Tx;
  const deps = {
    database: { transaction: async (fn: (tx: Tx) => unknown) => fn(tx) },
    items,
  } as unknown as ProductionDeps;
  return { png, record, items, tx, deps };
}
test("a skin reads the bound formal PNG without Blender and accepts reordered JSON keys", async () => {
  const { deps, tx, png } = renderSource();
  const bound = await bindModelRender(tx, deps, "game", "model", "render");
  const reordered = Object.fromEntries(Object.entries(bound).reverse());
  expect((await readModelRender(deps, "game", "model", "render", reordered)).png).toEqual(png);
  expect(deps.blender).toBeUndefined();
});
test("cross-model, preview and mismatched model snapshots cannot become skins", async () => {
  for (const patch of [{ model_id: "other" }, { recipe: { ...recipe } }, { model_sha256: "4".repeat(64) }]) {
    const { deps, tx, record, items } = renderSource();
    items.rendersByIds.mockResolvedValueOnce([{ ...record, ...patch }]);
    await expect(bindModelRender(tx, deps, "game", "model", "render")).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
    });
    expect(items.readBlob).not.toHaveBeenCalled();
  }
});
test("a changed stored PNG is refused before a skin is produced", async () => {
  const { deps, tx, items } = renderSource();
  const bound = await bindModelRender(tx, deps, "game", "model", "render");
  items.readBlob.mockResolvedValueOnce(new Uint8Array([1]));
  await expect(readModelRender(deps, "game", "model", "render", bound)).rejects.toMatchObject({
    code: "PRODUCTION_RENDER_FAILED",
  });
});
