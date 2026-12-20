import { etagOf, type Tx } from "@erp4/platform";
import { expect, test, vi } from "vitest";
import type { ItemsDeps } from "../../application/deps.ts";
import {
  getModelRender,
  listModelRenders,
  RenderPresetInput,
  saveRender,
  saveRenderPresets,
  setModelRenderCover,
} from "../../application/model-renders.ts";
import type { ModelRender } from "../../contract/model-renders.ts";

const tx = {} as Tx;
const model = "00000000-0000-7000-8000-000000000001";
const record = {
  id: "00000000-0000-7000-8000-000000000002",
  model_id: model,
  name: "小巴",
  recipe: {
    version: 1,
    purpose: "RENDER",
    projection: "ORTHOGRAPHIC",
    yaw_deg: 0,
    pitch_deg: 20,
    light: "STUDIO",
    pixel_width: 128,
    pixel_height: 128,
    transparent: true,
  },
  model_sha256: "a".repeat(64),
  image_id: `sha256:${"b".repeat(64)}`,
  content: { sha256: "c".repeat(64), size_bytes: 99, media_type: "image/png" },
  created_at: "2026-12-18T00:00:00.000Z",
} satisfies ModelRender;
function harness() {
  const items = {
    records: vi.fn(async () => [
      { id: model, content: { sha256: record.model_sha256, media_type: "model/gltf-binary" } },
    ]),
    lockAlive: vi.fn(async () => [{ id: model }]),
    lockForRanking: vi.fn(async () => [{ id: model }]),
    rendersByIds: vi.fn(async (): Promise<readonly ModelRender[]> => []),
    insertRender: vi.fn(),
    setRenderCover: vi.fn(),
    renderCovers: vi.fn(async () => new Map()),
    renderPresets: vi.fn(async () => ({ presets: [], revision: 0 })),
    replaceRenderPresets: vi.fn(),
  };
  const ledger = { markReferenced: vi.fn(async (): Promise<string[]> => []) };
  const audit = { record: vi.fn() };
  return { items, ledger, audit, deps: { items, ledger, audit, catalogs: { game: vi.fn() } } as unknown as ItemsDeps };
}
test("records claim a persistent blob and retry compares values independent of JSON key order", async () => {
  const h = harness();
  await saveRender(tx, h.deps, "g", record);
  expect(h.ledger.markReferenced).toHaveBeenCalledWith(tx, [record.content.sha256]);
  expect(h.items.insertRender).toHaveBeenCalledWith(tx, "g", record);
  h.items.rendersByIds.mockResolvedValueOnce([
    { ...record, recipe: JSON.parse(JSON.stringify(record.recipe, Object.keys(record.recipe).reverse())) },
  ]);
  await saveRender(tx, h.deps, "g", record);
  expect(h.items.insertRender).toHaveBeenCalledTimes(1);
});
test("missing files and changed models cannot create a persistent record", async () => {
  const h = harness();
  h.ledger.markReferenced.mockResolvedValueOnce(["missing"]);
  await expect(saveRender(tx, h.deps, "g", record)).rejects.toMatchObject({ code: "ITEM_CONTENT_MISSING" });
  await expect(saveRender(tx, h.deps, "g", { ...record, model_sha256: "f".repeat(64) })).rejects.toMatchObject({
    code: "VALIDATION_FAILED",
  });
  expect(h.items.insertRender).not.toHaveBeenCalled();
});
test("cover validates ownership before changing anything and normalizes IDs", async () => {
  const h = harness();
  h.items.rendersByIds.mockResolvedValue([{ ...record, model_id: "another" }]);
  await expect(setModelRenderCover(tx, h.deps, "g", model, record.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
  expect(h.items.setRenderCover).not.toHaveBeenCalled();
  h.items.rendersByIds.mockResolvedValue([record]);
  await setModelRenderCover(tx, h.deps, "g", model.toUpperCase(), record.id.toUpperCase());
  expect(h.items.lockAlive).not.toHaveBeenCalled();
  expect(h.items.setRenderCover).toHaveBeenCalledWith(tx, "g", model, record.id);
});
test("shared preset replacement requires current revision and validates duplicate names", async () => {
  const h = harness();
  const input = { presets: [{ name: "首页", recipe: record.recipe }] };
  await expect(saveRenderPresets(tx, h.deps, "g", input, undefined)).rejects.toMatchObject({
    code: "PRECONDITION_REQUIRED",
  });
  await expect(saveRenderPresets(tx, h.deps, "g", input, '"old"')).rejects.toMatchObject({
    code: "PRECONDITION_FAILED",
  });
  expect(h.items.replaceRenderPresets).not.toHaveBeenCalled();
  expect(await saveRenderPresets(tx, h.deps, "g", input, etagOf("g", 0))).toEqual({
    presets: input.presets,
    etag: etagOf("g", 1),
  });
  expect(RenderPresetInput.safeParse({ presets: [...input.presets, ...input.presets] }).success).toBe(false);
});
test("unknown models fail before reading render records", async () => {
  const h = harness();
  h.items.records.mockResolvedValueOnce([]);
  await expect(listModelRenders(tx, h.deps, "g", model, 1, 50)).rejects.toMatchObject({ code: "NOT_FOUND" });
  h.items.rendersByIds.mockResolvedValueOnce([record]);
  await expect(getModelRender(tx, h.deps, "g", model, record.id)).resolves.toEqual(record);
});
