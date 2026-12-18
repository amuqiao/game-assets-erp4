// 两个模型的图共用同一文件时，永久清除只能释放最后一个引用。
import { newId } from "@erp4/platform";
import { afterAll, beforeAll, expect, test } from "vitest";
import { getRenderPresets, saveRenderPresets, setModelRenderCover } from "../../application/model-renders.ts";
import type { ModelRender } from "../../contract/model-renders.ts";
import { asCli, GAME, type Harness, insertRaw, openHarness } from "./harness.ts";

let h: Harness, parts: ReturnType<Harness["parts"]>;
const recipe: ModelRender["recipe"] = {
  version: 1,
  purpose: "RENDER",
  projection: "ORTHOGRAPHIC",
  yaw_deg: 0,
  pitch_deg: 20,
  light: "STUDIO",
  pixel_width: 128,
  pixel_height: 128,
  transparent: true,
};
beforeAll(async () => {
  h = await openHarness();
  parts = h.parts();
  await asCli(() => h.database.transaction((tx) => parts.service.syncGradeLadders(tx, { regrade: true })));
});
afterAll(() => h?.close());
async function addModel(name: string) {
  return h.database.transaction((tx) => insertRaw(parts, tx, "card", { name }, [], "model/gltf-binary"));
}
async function render(model_id: string, sha: string, name = "视角"): Promise<ModelRender> {
  return h.database.transaction(async (tx) => {
    const [fact] = await parts.service.facts(tx, GAME, [model_id]);
    if (!fact) throw new Error("Model fixture missing");
    const result: ModelRender = {
      id: newId(),
      model_id,
      name,
      recipe,
      model_sha256: fact.content.sha256,
      image_id: `sha256:${"b".repeat(64)}`,
      content: { sha256: sha, size_bytes: 128, media_type: "image/png" },
      created_at: "2026-12-18T00:00:00.000Z",
    };
    await parts.service.registerBlob(tx, result.content);
    await parts.service.saveRender(tx, GAME, result);
    return result;
  });
}
test("frozen render records survive replay and soft deletion, and cover updates serialize", async () => {
  const model = await addModel("m1");
  const a = await render(model, "a".repeat(64));
  const b = await render(model, "b".repeat(64));
  await h.database.transaction((tx) => parts.service.saveRender(tx, GAME, a));
  await Promise.all(
    [a, b].map((r) =>
      asCli(() => h.database.transaction((tx) => setModelRenderCover(tx, parts.deps, GAME, model, r.id))),
    ),
  );
  const page = await h.database.transaction((tx) => parts.items.modelRenders(tx, GAME, model, 1, 1));
  expect(page.total).toBe(2);
  expect(page.items).toHaveLength(1);
  expect([a.id, b.id]).toContain(page.cover_id);
  const detail = await h.database.transaction((tx) => parts.useCases.get(tx, GAME, model));
  expect(detail.thumbnail).toEqual({ item_id: model, render_id: page.cover_id });
  const foreign = await addModel("other");
  await expect(
    asCli(() => h.database.transaction((tx) => setModelRenderCover(tx, parts.deps, GAME, foreign, a.id))),
  ).rejects.toMatchObject({ code: "NOT_FOUND" });
  expect(await h.database.transaction((tx) => parts.service.rendersByIds(tx, "other-game", [a.id]))).toEqual([]);
  await h.database.pool.query("UPDATE items.items SET deleted_at=now() WHERE id=$1", [model]);
  expect(await h.database.transaction((tx) => parts.service.rendersByIds(tx, GAME, [a.id]))).toEqual([a]);
  await expect(
    asCli(() => h.database.transaction((tx) => setModelRenderCover(tx, parts.deps, GAME, model, null))),
  ).rejects.toMatchObject({ code: "ITEM_DELETED" });
});
test("shared preset edits reject stale versions without changing the winner", async () => {
  const before = await h.database.transaction((tx) => getRenderPresets(tx, parts.deps, GAME));
  const input = { presets: [{ name: "首页", recipe }] };
  const results = await Promise.allSettled(
    [1, 2].map(() =>
      asCli(() => h.database.transaction((tx) => saveRenderPresets(tx, parts.deps, GAME, input, before.etag))),
    ),
  );
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
  const after = await h.database.transaction((tx) => getRenderPresets(tx, parts.deps, GAME));
  expect(after.presets).toEqual(input.presets);
  expect(after.etag).not.toEqual(before.etag);
});
test("render blobs stay referenced until the last model holder is gone", async () => {
  const sha = "c".repeat(64),
    a = await addModel("first"),
    b = await addModel("second");
  await render(a, sha);
  await render(b, sha);
  for (const [model, expected] of [
    [a, false],
    [b, true],
  ] as const) {
    const digests = await h.database.transaction((tx) => parts.items.renderDigests(tx, [model]));
    expect(digests).toEqual([sha]);
    await h.database.transaction(async (tx) => {
      await parts.deps.clear.removeAll(tx, [model]);
      await parts.deps.trash.unreference(tx, [sha]);
    });
    const result = await h.database.pool.query("SELECT unreferenced_since FROM items.blobs WHERE sha256=$1", [sha]);
    expect(result.rows[0].unreferenced_since !== null).toBe(expected);
  }
});
