// 单图按 GLB 头拆分，成套图从同一 GLB 分别出图。步骤结果只保留对象引用。
import { AppError, sha256Hex, type Tx } from "@erp4/platform";
import { type ModelBuilderDeclaration, modelAsset, type ProductDeclaration, type RenderRecipeContent } from "@erp4/sdk";
import { decodePng, PngError } from "@erp4/sdk/png";
import { commitProduction, type ProductionCommit } from "./commit.ts";
import { renderOriginal } from "./model-render.ts";
import type { ProductionDeps, RenderExecutor } from "./ports.ts";
import { type StoredItem, type StoredOutput, storeOutput } from "./store-output.ts";

// 普通建模任务首图。专用制作包直接使用烘焙成图。
const DEFAULT_MODEL_PREVIEW: RenderRecipeContent = {
  version: 1,
  purpose: "PREVIEW",
  projection: "ORTHOGRAPHIC",
  yaw_deg: -45,
  pitch_deg: 20,
  light: "STUDIO",
  pixel_width: 512,
  pixel_height: 512,
  transparent: true,
};

type Bake = NonNullable<ModelBuilderDeclaration["bake"]>;
export interface BuildOutput extends StoredOutput {
  readonly preview?: { content: StoredItem["content"]; created_at: string };
  readonly baked?: {
    delivery?: ReturnType<NonNullable<Bake["delivery"]>>;
    model: StoredItem;
    images: { operation: string; width: number; height: number }[];
  };
}

function invalid(): never {
  throw new AppError("PRODUCTION_OUTPUT_INVALID", { detail: "模型、烘焙原图或操作顺序与制作合同不符" });
}

export function splitBake(bytes: Uint8Array, image_id: string) {
  if (bytes.length < 20) invalid();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const size = view.getUint32(8, true);
  if (view.getUint32(0, true) !== 0x46546c67 || size < 20 || size + 26 > bytes.length) invalid();
  const png = bytes.subarray(size);
  if (png[25] !== 6) invalid();
  try {
    const { width, height, data } = decodePng(png, { max_dimension: 4096 });
    let visible = false;
    let left = width,
      top = height,
      right = 0,
      bottom = 0;
    for (let i = 0; i < width * height; i++) {
      if (!data[i * 4 + 3]) continue;
      if (i < width || i >= width * (height - 1) || i % width === 0 || i % width === width - 1) invalid();
      visible = true;
      const x = i % width,
        y = Math.floor(i / width);
      left = Math.min(left, x);
      right = Math.max(right, x + 1);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y + 1);
    }
    if (!visible) invalid();
    return {
      bounds: [left, top, right, bottom],
      model: bytes.subarray(0, size),
      render: { png, width, height, image_id },
      digest: sha256Hex(png),
    };
  } catch (e) {
    if (e instanceof PngError) invalid();
    throw e;
  }
}

export async function storeBake(
  deps: ProductionDeps,
  game: string,
  product: ProductDeclaration,
  bake: Bake,
  params: Record<string, unknown>,
  pair: ReturnType<typeof splitBake>,
  image: StoredOutput,
): Promise<BuildOutput> {
  if (image.items[0]?.content.sha256 !== pair.digest || image.items[0]?.content.media_type !== "image/png") invalid();
  const stored = await storeOutput(deps, product, 1, deps.items.contentMaxBytes(game, product.id), {
    items: [
      { attributes: bake.modelAttributes(params), content: { bytes: pair.model, media_type: "model/gltf-binary" } },
    ],
  });
  const model = stored.items[0];
  if (!model) invalid();
  return {
    ...image,
    baked: {
      ...(bake.delivery ? { delivery: bake.delivery(params, pair.bounds) } : {}),
      model,
      images: [{ operation: bake.operation, width: pair.render.width, height: pair.render.height }],
    },
  };
}

export async function commitBake(
  tx: Tx,
  deps: ProductionDeps,
  commit: ProductionCommit,
  stored: BuildOutput,
  builder: ModelBuilderDeclaration,
  imageId: string,
) {
  const pair = stored.baked;
  const operations = builder.series?.operations ?? (builder.bake ? [builder.bake.operation] : []);
  if (
    !pair ||
    !operations.length ||
    pair.images.length !== operations.length ||
    stored.items.length !== operations.length ||
    pair.images.some((image, i) => image.operation !== operations[i])
  )
    invalid();
  const { model } = pair;
  const [id] = await deps.items.createItems(tx, {
    game_id: commit.game_id,
    product_id: "model_asset",
    producer_job_id: commit.job_id,
    items: [{ content: model.content, attributes: model.attributes, report: null, sources: [], recommended: false }],
  });
  if (!id) invalid();
  const result = await commitProduction(tx, deps, { ...commit, inputs: [{ role: "model", many: false, ids: [id] }] });
  for (const [index, { operation, width, height }] of pair.images.entries()) {
    const png = stored.items[index];
    const original = result.result.items[index]?.item_id;
    if (!png) invalid();
    if (!original) invalid();
    await deps.items.saveBake(tx, commit.game_id, {
      model_id: id,
      name: String(model.attributes.name),
      model_sha256: model.content.sha256,
      image_id: imageId,
      content: png.content,
      recipe: {
        purpose: "BAKE",
        builder_id: builder.id,
        version: builder.version,
        source_sha256: builder.source_sha256,
        operation,
        pixel_width: width,
        pixel_height: height,
        original_item_id: original,
        ...(pair.delivery ? { delivery: pair.delivery } : {}),
      },
    });
  }
  return { ...result, outputs: [...(result.outputs ?? []), { ref_kind: "ITEM" as const, ref_id: id }] };
}

// 普通建模器提交前用已验证的 GLB 出首图。出图失败则整次建模失败，不能留下无图的产件。
export async function storePreview(
  deps: ProductionDeps,
  executor: RenderExecutor,
  stored: StoredOutput,
  bytes: Uint8Array,
  signal: AbortSignal,
  created_at: string,
): Promise<BuildOutput> {
  if (stored.items[0]?.content.sha256 !== sha256Hex(bytes)) invalid();
  const { png } = await renderOriginal(executor, bytes, DEFAULT_MODEL_PREVIEW, signal);
  const sha256 = sha256Hex(png);
  await deps.database.transaction((tx) => deps.items.registerBlob(tx, { sha256, size_bytes: png.byteLength }));
  const content = await deps.items.putBlob(png, "image/png");
  signal.throwIfAborted();
  return { ...stored, preview: { content, created_at } };
}

export async function commitModel(
  tx: Tx,
  deps: ProductionDeps,
  commit: ProductionCommit,
  stored: BuildOutput,
  imageId: string,
) {
  const model = stored.items[0];
  if (!stored.preview || !model) invalid();
  const result = await commitProduction(tx, deps, commit);
  const id = result.result.items[0]?.item_id;
  if (!id) invalid();
  await deps.items.saveRender(tx, commit.game_id, {
    id: commit.job_id,
    model_id: id,
    name: "默认预览",
    model_sha256: model.content.sha256,
    image_id: imageId,
    recipe: DEFAULT_MODEL_PREVIEW,
    ...stored.preview,
  });
  return result;
}

// 按封存工序顺序执行，逐张验证，只有全部成功后才允许一次性登记。
export async function bakeSeries(
  executor: RenderExecutor,
  game: string,
  builder: ModelBuilderDeclaration,
  model: Uint8Array,
  params: Record<string, unknown>,
  signal: AbortSignal,
) {
  if (!builder.series) invalid();
  if (!modelAsset.validate_content || modelAsset.validate_content(model, builder.series.modelAttributes(params)).length)
    invalid();
  const images = [];
  for (const operation of builder.series.operations) {
    signal.throwIfAborted();
    const request = {
      game_id: game,
      builder_id: builder.id,
      version: builder.version,
      source_sha256: builder.source_sha256,
      operation,
      params: {},
    };
    const png = await executor.run(executor.imageId, model, new TextEncoder().encode(JSON.stringify(request)), signal);
    signal.throwIfAborted();
    try {
      const { width, height, data } = decodePng(png);
      if (png[25] !== 6 || !data.some((v, i) => i % 4 === 3 && v > 0) || !data.some((v, i) => i % 4 === 3 && v === 0))
        invalid();
      images.push({ operation, width, height, png, digest: sha256Hex(png) });
    } catch (error) {
      if (error instanceof PngError) invalid();
      throw error;
    }
  }
  return images;
}

export async function storeSeries(
  deps: ProductionDeps,
  game: string,
  product: ProductDeclaration,
  series: NonNullable<ModelBuilderDeclaration["series"]>,
  params: Record<string, unknown>,
  bytes: Uint8Array,
  images: Awaited<ReturnType<typeof bakeSeries>>,
  output: StoredOutput,
): Promise<BuildOutput> {
  if (
    output.items.length !== images.length ||
    images.some(
      ({ digest }, i) =>
        output.items[i]?.content.sha256 !== digest || output.items[i]?.content.media_type !== "image/png",
    )
  )
    invalid();
  const {
    items: [model],
  } = await storeOutput(deps, product, 1, deps.items.contentMaxBytes(game, product.id), {
    items: [{ attributes: series.modelAttributes(params), content: { bytes, media_type: "model/gltf-binary" } }],
  });
  if (!model) invalid();
  return {
    ...output,
    baked: { model, images: images.map(({ operation, width, height }) => ({ operation, width, height })) },
  };
}
