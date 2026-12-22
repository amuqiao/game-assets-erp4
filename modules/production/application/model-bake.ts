// 同一次执行产出模型和原图。GLB 头的总长度划分两份文件，步骤结果只保留对象引用。
import { AppError, sha256Hex, type Tx } from "@erp4/platform";
import type { ModelBuilderDeclaration, ProductDeclaration } from "@erp4/sdk";
import { decodePng, PngError } from "@erp4/sdk/png";
import { commitProduction, type ProductionCommit } from "./commit.ts";
import type { ProductionDeps } from "./ports.ts";
import { type StoredItem, type StoredOutput, storeOutput } from "./store-output.ts";

type Bake = NonNullable<ModelBuilderDeclaration["bake"]>;
export interface BuildOutput extends StoredOutput {
  readonly baked?: { model: StoredItem; width: number; height: number };
}

function invalid(): never {
  throw new AppError("PRODUCTION_OUTPUT_INVALID", { detail: "烘焙结果必须包含完整模型和带透明边距的原始 PNG" });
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
    for (let i = 0; i < width * height; i++) {
      if (!data[i * 4 + 3]) continue;
      if (i < width || i >= width * (height - 1) || i % width === 0 || i % width === width - 1) invalid();
      visible = true;
    }
    if (!visible) invalid();
    return { model: bytes.subarray(0, size), render: { png, width, height, image_id }, digest: sha256Hex(png) };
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
  return { ...image, baked: { model, width: pair.render.width, height: pair.render.height } };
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
  const png = stored.items[0];
  if (!pair || !png || !builder.bake) invalid();
  const { model, width, height } = pair;
  const [id] = await deps.items.createItems(tx, {
    game_id: commit.game_id,
    product_id: "model_asset",
    producer_job_id: commit.job_id,
    items: [{ content: model.content, attributes: model.attributes, report: null, sources: [], recommended: false }],
  });
  if (!id) invalid();
  const result = await commitProduction(tx, deps, { ...commit, inputs: [{ role: "model", many: false, ids: [id] }] });
  const original = result.result.items[0]?.item_id;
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
      operation: builder.bake.operation,
      pixel_width: width,
      pixel_height: height,
      original_item_id: original,
    },
  });
  return { ...result, outputs: [...(result.outputs ?? []), { ref_kind: "ITEM" as const, ref_id: id }] };
}
