// 离线收据只证明上传者声明的文件与库中原件一致，不授予执行或正式生产权限。
import { AppError, newId, sha256Hex, type Tx } from "@erp4/platform";
import { decodePng, PngError } from "@erp4/sdk/png";
import { z } from "zod";
import { BakeRecipe, type ModelRender, type PreparedBake as Prepared } from "../contract/model-renders.ts";
import type { ItemsDeps } from "./deps.ts";
import type { UploadedFile } from "./import-item.ts";
import { requireModel } from "./model-renders.ts";

const digest = BakeRecipe.shape.source_sha256;
export const BakeMetadata = z.strictObject({
  name: z.string().trim().min(1).max(120),
  operation: BakeRecipe.shape.operation,
  original_item_id: BakeRecipe.shape.original_item_id,
  delivery: BakeRecipe.shape.delivery,
  receipt: z.strictObject({
    game_id: z.string().min(1).max(100),
    builder_id: BakeRecipe.shape.builder_id,
    version: BakeRecipe.shape.version,
    source_sha256: digest,
    image_id: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    model_sha256: digest,
    files: z.record(z.string().regex(/^[a-z][a-z0-9_]{0,49}\.png$/), digest).refine((f) => Object.keys(f).length <= 64),
  }),
});

function reject(detail: string): never {
  throw new AppError("VALIDATION_FAILED", { detail });
}

function dimensions(file: UploadedFile) {
  if (file.media_type !== "image/png") reject("烘焙图须为 PNG");
  try {
    const { width, height, data } = decodePng(file.bytes, { max_dimension: 4096 });
    if (
      file.bytes[25] !== 6 ||
      !data.some((v, i) => i % 4 === 3 && v > 0) ||
      !data.some((v, i) => i % 4 === 3 && v === 0)
    )
      reject("烘焙图须为有可见内容和透明背景的 RGBA 图片");
    return { pixel_width: width, pixel_height: height };
  } catch (error) {
    if (error instanceof PngError) reject("烘焙图不是有效的 PNG 或尺寸超过限制");
    throw error;
  }
}

async function checkBake(tx: Tx, deps: ItemsDeps, game: string, r: Prepared, commit: boolean) {
  const original = r.recipe.original_item_id;
  const ids = original ? [r.model_id, original] : [r.model_id];
  // 按件 ID 一次取锁，最终写锁让同一模型的查重、登记、回收与封面修改串行。
  const locked = commit ? await deps.items.lockForRanking(tx, game, ids) : await deps.items.lockAlive(tx, game, ids);
  const model = await requireModel(tx, deps, game, r.model_id, false);
  if (!locked.some((x) => x.id === r.model_id)) throw new AppError("ITEM_DELETED");
  if (model.content.sha256 !== r.model_sha256) reject("收据与模型原件不一致");
  const prior = await deps.items.findBake(tx, game, r);
  if (prior) {
    if (prior.name !== r.name || prior.recipe.purpose !== "BAKE" || prior.recipe.original_item_id !== original)
      reject("相同烘焙结果已登记，名称或原图件编号冲突");
    return prior;
  }
  if (original && r.recipe.delivery && (await deps.items.bakeOutputs(tx, game, [original])).length)
    reject("该原图已有烘焙交付，变更需生产新件");
  if (original) {
    const [item] = await deps.items.records(tx, game, [original]);
    if (
      !locked.some((x) => x.id === original) ||
      !item ||
      item.content.media_type !== "image/png" ||
      item.content.sha256 !== r.content.sha256
    )
      reject("原图件须是本游戏中与烘焙图内容一致的有效 PNG");
  }
  return undefined;
}

export async function prepareBake(
  tx: Tx,
  deps: ItemsDeps,
  game: string,
  model: string,
  metadata: z.output<typeof BakeMetadata>,
  file: UploadedFile,
): Promise<Prepared | ModelRender> {
  deps.catalogs.game(game);
  const { receipt, operation, name, original_item_id } = metadata;
  if (metadata.delivery && !original_item_id) reject("烘焙交付必须关联原图件");
  const { builder_id, version, source_sha256, image_id, model_sha256 } = receipt;
  const sha256 = sha256Hex(file.bytes);
  if (receipt.game_id !== game || receipt.files[`${operation.toLowerCase()}.png`] !== sha256)
    reject("游戏、烘焙工序或图片摘要与收据不一致");
  const r: Prepared = {
    model_id: model,
    name,
    model_sha256,
    image_id,
    content: { sha256, size_bytes: file.bytes.byteLength, media_type: "image/png" },
    recipe: {
      purpose: "BAKE",
      builder_id,
      version,
      source_sha256,
      operation,
      ...dimensions(file),
      ...(metadata.delivery ? { delivery: metadata.delivery } : {}),
      ...(original_item_id ? { original_item_id: original_item_id.toLowerCase() } : {}),
    },
  };
  const prior = await checkBake(tx, deps, game, r, false);
  if (prior) return prior;
  await deps.ledger.register(tx, sha256, r.content.size_bytes);
  return r;
}

export async function commitBake(tx: Tx, deps: ItemsDeps, game: string, r: Prepared): Promise<ModelRender> {
  const prior = await checkBake(tx, deps, game, r, true);
  if (prior) return prior;
  const missing = await deps.ledger.markReferenced(tx, [r.content.sha256]);
  if (missing.length) throw new AppError("ITEM_CONTENT_MISSING");
  const record = { ...r, id: newId(), created_at: new Date().toISOString() };
  await deps.items.insertRender(tx, game, record);
  await deps.audit.record(tx, {
    object: { kind: "ITEM", id: r.model_id, name: r.name },
    action: "MODEL_BAKE_IMPORT",
    after: { render_id: record.id, sha256: r.content.sha256, recipe: r.recipe },
  });
  return record;
}
