// 模型交接与只取渲染图共用不可变的显式选择。导出不提交计算、不读取当前封面或共享预设。
import { AppError, type BlobRef, blobKey, sha256Hex, type Tx } from "@erp4/platform";
import { zipEntryProblems } from "@erp4/sdk";
import type { ModelRender } from "../contract/index.ts";
import { ITEM_EXPORT_MAX_BYTES } from "../domain/export.ts";
import type { ExportDeps, ExportIo, ItemRecord, ItemStore, PackEntry } from "./ports.ts";

export interface ModelExport {
  readonly kind: "RENDERS" | "HANDOFF";
  readonly render_ids: readonly string[];
  readonly include_recipes: boolean;
}
type Reader = Pick<ItemStore, "records" | "rendersByIds">;
interface Selected {
  model: ItemRecord;
  renders: ModelRender[];
}

export async function selectModels(
  tx: Tx,
  store: Reader,
  game: string,
  ids: readonly string[],
  options: ModelExport,
  prefix: string,
  admission: boolean,
): Promise<Selected[]> {
  function reject(message: string): never {
    if (!admission) throw new AppError("ITEM_CONTENT_MISSING", { detail: message });
    throw new AppError("VALIDATION_FAILED", {
      errors: [{ pointer: `${prefix}/model_export`, code: "NOT_ALLOWED", message }],
    });
  }
  const models = ids.map((id) => id.toLowerCase()).sort();
  const selected = options.render_ids.map((id) => id.toLowerCase()).sort();
  if (new Set(models).size !== models.length || new Set(selected).size !== selected.length)
    reject("模型或渲染记录重复");
  if (options.kind === "RENDERS" && (options.include_recipes || !selected.length))
    reject("仅导出图片时请选择渲染记录且不要附带配方");
  const records = await store.records(tx, game, models);
  const byModel = new Map<string, Selected>();
  for (const model of records) {
    if (model.game_id !== game || model.product_id !== "model_asset" || (admission && model.deleted_at))
      reject("请选择当前游戏的可用三维模型");
    byModel.set(model.id, { model, renders: [] });
  }
  const renders = new Map((selected.length ? await store.rendersByIds(tx, game, selected) : []).map((r) => [r.id, r]));
  for (const id of selected) {
    const r = renders.get(id);
    if (!r) reject("渲染记录不存在");
    const group = byModel.get(r.model_id);
    if (!group || group.model.content.sha256 !== r.model_sha256) reject("渲染记录不属于所选模型");
    group.renders.push(r);
  }
  return models.map((id) => {
    const group = byModel.get(id);
    if (!group || (options.kind === "RENDERS" && group.renders.length === 0))
      reject("模型不存在或没有选中该模型的渲染图");
    return group;
  });
}

const json = (value: unknown) => new TextEncoder().encode(`${JSON.stringify(value, null, 2)}\n`);
export async function exportModels(
  deps: ExportDeps,
  io: ExportIo,
  game: string,
  ids: readonly string[],
  options: ModelExport,
) {
  const groups = await deps.database.transaction((tx) => selectModels(tx, deps.items, game, ids, options, "", false));
  const handoff = options.kind === "HANDOFF";
  const entries: PackEntry[] = [];
  const files: { path: string; ref: BlobRef }[] = [];
  const models = groups.map(({ model, renders }) => {
    const path = `${model.id}/model.glb`;
    if (handoff) files.push({ path, ref: model.content });
    return {
      id: model.id,
      path,
      name: model.attributes.name,
      origin: model.attributes.origin,
      license: model.attributes.license,
      sha256: model.content.sha256,
      renders: renders.map((r) => {
        const png = `${model.id}/renders/${r.id}.png`;
        files.push({ path: png, ref: r.content });
        const recipePath = `${model.id}/recipes/${r.id}.json`;
        const recipe = json(r.recipe);
        if (options.include_recipes) entries.push({ path: recipePath, bytes: recipe, level: 6 });
        return {
          id: r.id,
          name: r.name,
          path: png,
          sha256: r.content.sha256,
          image_id: r.image_id,
          purpose: r.recipe.purpose,
          ...(options.include_recipes ? { recipe: { path: recipePath, sha256: sha256Hex(recipe) } } : {}),
        };
      }),
    };
  });
  if (handoff)
    entries.push({
      path: "manifest.json",
      bytes: json({ format: "erp4.model-handoff", version: 1, game_id: game, models }),
      level: 6,
    });
  const total = files.reduce((n, f) => n + f.ref.size_bytes, 0) + entries.reduce((n, e) => n + e.bytes.length, 0);
  const tooLarge = () => new AppError("ITEM_EXPORT_TOO_LARGE", { detail: "模型导出包超过大小上限" });
  if (total > ITEM_EXPORT_MAX_BYTES) throw tooLarge();
  const paths = [...files, ...entries].map((f) => f.path);
  if (new Set(paths).size !== paths.length || paths.some((p) => zipEntryProblems(p).length))
    throw new AppError("EXPORT_OUTPUT_INVALID", { detail: "模型包条目路径无效" });
  for (const { path, ref } of files) {
    io.signal.throwIfAborted();
    const bytes = await deps.readObject(blobKey(ref.sha256));
    if (!bytes || bytes.byteLength !== ref.size_bytes || sha256Hex(bytes) !== ref.sha256)
      throw new AppError("ITEM_CONTENT_MISSING", { detail: "模型或渲染图缺失，或与登记摘要不符" });
    entries.push({ path, bytes, level: 0 });
  }
  const zip = await io.zip(entries);
  io.signal.throwIfAborted();
  if (zip.length > ITEM_EXPORT_MAX_BYTES) throw tooLarge();
  const file = await io.writeFile(handoff ? "model-handoff.zip" : "renders.zip", "application/zip", zip);
  return { value: { item_count: models.length }, files: [file] };
}
