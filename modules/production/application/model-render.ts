import { isDeepStrictEqual } from "node:util";
// 参数与环境在任务受理时冻结，图片由模型的持久渲染记录持有。
import { AppError, sha256Hex, type Tx } from "@erp4/platform";
import { type InputItem, modelAsset, RenderRecipeContent } from "@erp4/sdk";
import { decodePng, PngError } from "@erp4/sdk/png";
import { z } from "zod";
import type { BlenderExecutor, ProductionDeps } from "./ports.ts";

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const RenderBasis = z.strictObject({
  image_id: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  model_sha256: digest,
  recipe: RenderRecipeContent,
});
function failed(detail: string): never {
  throw new AppError("PRODUCTION_RENDER_FAILED", { detail });
}
export function freezeRender(executor: BlenderExecutor | undefined, model_sha256: string, recipe: RenderRecipeContent) {
  if (!executor)
    throw new AppError("VALIDATION_FAILED", { detail: "本机未配置 Blender 渲染镜像，无法提交三维出图任务" });
  if (recipe.purpose === "RENDER" && Math.max(recipe.pixel_width, recipe.pixel_height) > 2048)
    throw new AppError("VALIDATION_FAILED", {
      errors: [{ pointer: "/params/recipe", code: "OUT_OF_RANGE", message: "正式图单边不能超过 2048 像素" }],
    });
  return RenderBasis.parse({ image_id: executor.imageId, model_sha256, recipe });
}
export function checkRenderEnvironment(executor: BlenderExecutor | undefined, basis: unknown) {
  const parsed = RenderBasis.safeParse(basis);
  if (!parsed.success || parsed.data.image_id !== executor?.imageId) failed("任务受理时的渲染环境已变化，不能继续执行");
  return parsed.data;
}
export async function renderOriginal(
  executor: BlenderExecutor,
  model: Uint8Array,
  recipe: RenderRecipeContent,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  // 固定镜像使用自己的线协议，工作台、CLI 和持久记录只使用 SDK 合同。
  const input = {
    version: recipe.version,
    purpose: recipe.purpose.toLowerCase(),
    projection: recipe.projection.toLowerCase(),
    yaw_deg: recipe.yaw_deg,
    pitch_deg: recipe.pitch_deg,
    light: recipe.light.toLowerCase(),
    width: recipe.pixel_width,
    height: recipe.pixel_height,
    transparent: recipe.transparent,
  };
  const png = await executor.run(executor.imageId, model, new TextEncoder().encode(JSON.stringify(input)), signal);
  signal.throwIfAborted();
  const invalid = (detail: string) => new AppError("PRODUCTION_OUTPUT_INVALID", { detail });
  let decoded: ReturnType<typeof decodePng>;
  try {
    decoded = decodePng(png, { max_dimension: Math.max(recipe.pixel_width, recipe.pixel_height) });
  } catch (error) {
    if (error instanceof PngError) throw invalid("渲染结果不是完整的 PNG 图片");
    throw error;
  }
  const { width, height, data } = decoded;
  if (width !== recipe.pixel_width || height !== recipe.pixel_height) throw invalid("出图尺寸与配方不一致");
  let visible = false,
    transparent = false;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] !== 0) visible = true;
    if (data[i] !== 255) transparent = true;
  }
  if (!visible || transparent !== recipe.transparent) throw invalid("图片为空或背景透明度与配方不一致");
  return { png, image_id: executor.imageId, width, height };
}

export async function renderBound(
  executor: BlenderExecutor | undefined,
  basis: unknown,
  model: InputItem,
  signal: AbortSignal,
) {
  const frozen = checkRenderEnvironment(executor, basis);
  if (!executor || model.sha256 !== frozen.model_sha256) failed("三维输入摘要与受理记录不一致");
  const issues = modelAsset.validate_content?.(model.content, model.attributes);
  if (issues?.length) failed(issues.join("；"));
  return renderOriginal(executor, model.content, frozen.recipe, signal);
}

export async function bindModelRender(tx: Tx, deps: ProductionDeps, game: string, modelId: string, renderId: string) {
  const [record] = await deps.items.rendersByIds(tx, game, [renderId]);
  const [model] = await deps.items.facts(tx, game, [modelId]);
  if (
    !record ||
    record.model_id !== modelId ||
    record.recipe.purpose !== "RENDER" ||
    !model ||
    model.product_id !== "model_asset" ||
    model.content.sha256 !== record.model_sha256
  )
    throw new AppError("VALIDATION_FAILED", {
      errors: [{ pointer: "/params/render_id", code: "NOT_ALLOWED", message: "请选择该模型的正式渲染记录" }],
    });
  return {
    render_id: record.id,
    model_id: modelId,
    model_sha256: record.model_sha256,
    content_sha256: record.content.sha256,
    image_id: record.image_id,
  };
}
export async function readModelRender(
  deps: ProductionDeps,
  game: string,
  modelId: string,
  renderId: string,
  basis: unknown,
) {
  const record = await deps.database.transaction(async (tx) => {
    const frozen = await bindModelRender(tx, deps, game, modelId, renderId);
    if (!isDeepStrictEqual(frozen, basis)) failed("渲染来源与受理记录不一致");
    return (await deps.items.rendersByIds(tx, game, [renderId]))[0];
  });
  if (!record) failed("渲染记录已不存在");
  const png = await deps.items.readBlob(record.content);
  if (!png || sha256Hex(png) !== record.content.sha256) failed("渲染图片已不存在或摘要不符");
  const image = decodePng(png, { max_dimension: 2048 });
  if (image.width !== record.recipe.pixel_width || image.height !== record.recipe.pixel_height)
    failed("渲染图片尺寸与记录不一致");
  return { png, image_id: record.image_id, width: image.width, height: image.height };
}
