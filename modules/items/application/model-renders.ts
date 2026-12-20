import { isDeepStrictEqual } from "node:util";
// 渲染记录归模型所有，任务提交和界面操作共享同一组判定。
import { AppError, checkIfMatch, etagOf, type Tx } from "@erp4/platform";
import { RenderRecipeContent } from "@erp4/sdk";
import { z } from "zod";
import type { ModelRender } from "../contract/model-renders.ts";
import type { ItemsDeps } from "./deps.ts";
import { isItemId } from "./problems.ts";

export const RenderPresetInput = z
  .strictObject({
    presets: z.array(z.strictObject({ name: z.string().trim().min(1).max(120), recipe: RenderRecipeContent })).max(200),
  })
  .superRefine((v, ctx) => {
    if (new Set(v.presets.map((p) => p.name)).size !== v.presets.length)
      ctx.addIssue({ code: "custom", message: "预设名称不能重复", path: ["presets"] });
  });
export async function requireModel(tx: Tx, deps: ItemsDeps, game: string, id: string, live: boolean) {
  deps.catalogs.game(game);
  const [record] = isItemId(id) ? await deps.items.records(tx, game, [id.toLowerCase()]) : [];
  if (!record) throw new AppError("NOT_FOUND", { detail: "三维模型不存在" });
  if (record.content.media_type !== "model/gltf-binary")
    throw new AppError("VALIDATION_FAILED", { detail: "该件不是三维模型" });
  if (live) {
    const locked = await deps.items.lockAlive(tx, game, [record.id]);
    if (!locked.length) throw new AppError("ITEM_DELETED");
  }
  return record;
}
export async function listModelRenders(tx: Tx, deps: ItemsDeps, game: string, id: string, page: number, size: number) {
  await requireModel(tx, deps, game, id, false);
  return { ...(await deps.items.modelRenders(tx, game, id.toLowerCase(), page, size)), page, page_size: size };
}
export async function getModelRender(tx: Tx, deps: ItemsDeps, game: string, model: string, id: string) {
  await requireModel(tx, deps, game, model, false);
  const [r] = await deps.items.rendersByIds(tx, game, [id]);
  if (!r || r.model_id !== model.toLowerCase()) throw new AppError("NOT_FOUND", { detail: "渲染记录不存在" });
  return r;
}
export async function saveRender(tx: Tx, deps: ItemsDeps, game: string, r: ModelRender) {
  r = {
    ...r,
    id: r.id.toLowerCase(),
    model_id: r.model_id.toLowerCase(),
    created_at: new Date(r.created_at).toISOString(),
  };
  const model = await requireModel(tx, deps, game, r.model_id, true);
  const recipe = RenderRecipeContent.parse(r.recipe);
  if (
    model.content.sha256 !== r.model_sha256 ||
    r.content.media_type !== "image/png" ||
    !/^sha256:[a-f0-9]{64}$/.test(r.image_id)
  )
    throw new AppError("VALIDATION_FAILED", { detail: "模型渲染记录与原件不一致" });
  const [existing] = await deps.items.rendersByIds(tx, game, [r.id]);
  if (existing) {
    if (!isDeepStrictEqual(existing, r))
      throw new AppError("VALIDATION_FAILED", { detail: "任务已登记不同的渲染结果" });
    return;
  }
  const missing = await deps.ledger.markReferenced(tx, [r.content.sha256]);
  if (missing.length) throw new AppError("ITEM_CONTENT_MISSING");
  await deps.items.insertRender(tx, game, { ...r, recipe });
}
export async function setModelRenderCover(tx: Tx, deps: ItemsDeps, game: string, model: string, id: string | null) {
  model = model.toLowerCase();
  if (id !== null) id = id.toLowerCase();
  const locked = await deps.items.lockForRanking(tx, game, [model]);
  await requireModel(tx, deps, game, model, false);
  if (!locked.length) throw new AppError("ITEM_DELETED");
  // 模型写锁令清除、两次封面更新和渲染登记互斥。
  if (id !== null) await getModelRender(tx, deps, game, model, id);
  const before = (await deps.items.renderCovers(tx, game, [model])).get(model) ?? null;
  await deps.items.setRenderCover(tx, game, model, id);
  await deps.audit.record(tx, {
    object: { kind: "ITEM", id: model, name: model },
    action: "MODEL_RENDER_COVER_SET",
    before: { render_id: before },
    after: { render_id: id },
  });
}
export async function getRenderPresets(tx: Tx, deps: ItemsDeps, game: string) {
  deps.catalogs.game(game);
  const r = await deps.items.renderPresets(tx, game, false);
  return { presets: r.presets, etag: etagOf(game, r.revision) };
}
export async function saveRenderPresets(
  tx: Tx,
  deps: ItemsDeps,
  game: string,
  input: z.output<typeof RenderPresetInput>,
  ifMatch: string | undefined,
) {
  deps.catalogs.game(game);
  const parsed = RenderPresetInput.parse(input);
  const r = await deps.items.renderPresets(tx, game, true);
  checkIfMatch(ifMatch, etagOf(game, r.revision));
  await deps.items.replaceRenderPresets(tx, game, parsed.presets, r.revision + 1);
  await deps.audit.record(tx, {
    object: { kind: "PRESET", id: "render-presets", name: game },
    action: "RENDER_PRESETS_SAVE",
    before: { presets: r.presets },
    after: { presets: parsed.presets },
  });
  return { presets: parsed.presets, etag: etagOf(game, r.revision + 1) };
}
