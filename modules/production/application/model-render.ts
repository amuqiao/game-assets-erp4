// 模型与配方是有归属的件。环境在受理时确定，执行器不接受来自任务参数的路径、镜像或命令。
import { AppError, type Tx } from "@erp4/platform";
import { decodeRenderRecipe, type InputItem, modelAsset, type RenderRecipeContent } from "@erp4/sdk";
import { decodePng, PngError } from "@erp4/sdk/png";
import { z } from "zod";
import type { BlenderExecutor, ProductionDeps } from "./ports.ts";

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const RenderBasis = z.strictObject({
  image_id: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  purpose: z.enum(["preview", "render"]),
  model_sha256: digest,
  recipe_sha256: digest,
});
type Purpose = RenderRecipeContent["purpose"];

function failed(detail: string): never {
  throw new AppError("PRODUCTION_RENDER_FAILED", { detail });
}

export async function freezeRender(
  tx: Tx,
  deps: ProductionDeps,
  game: string,
  params: Readonly<Record<string, unknown>>,
  purpose: Purpose,
  maxDimension: number,
) {
  const image = deps.blender?.imageId;
  if (!image) throw new AppError("VALIDATION_FAILED", { detail: "本机未配置 Blender 渲染镜像，无法提交三维出图任务" });
  const modelId = String(params.model).toLowerCase(),
    recipeId = String(params.recipe).toLowerCase();
  const facts = await deps.items.facts(tx, game, [modelId, recipeId]);
  const model = facts.find((f) => f.id === modelId);
  const recipe = facts.find((f) => f.id === recipeId);
  if (
    model?.product_id !== "model_asset" ||
    recipe?.product_id !== "render_recipe" ||
    recipe.attributes.purpose !== purpose
  ) {
    throw new AppError("VALIDATION_FAILED", {
      errors: [
        {
          pointer: "/params/recipe",
          code: "NOT_ALLOWED",
          message: purpose === "preview" ? "请选用预览配方" : "请选用正式出图配方",
        },
      ],
    });
  }
  const { width, height } = recipe.attributes;
  if (typeof width !== "number" || typeof height !== "number" || Math.max(width, height) > maxDimension)
    throw new AppError("VALIDATION_FAILED", {
      errors: [{ pointer: "/params/recipe", code: "OUT_OF_RANGE", message: `该产品单边不能超过 ${maxDimension} 像素` }],
    });
  return RenderBasis.parse({
    image_id: image,
    purpose,
    model_sha256: model.content.sha256,
    recipe_sha256: recipe.content.sha256,
  });
}

export function checkRenderEnvironment(executor: BlenderExecutor | undefined, basis: unknown, purpose: Purpose) {
  const parsed = RenderBasis.safeParse(basis);
  if (!parsed.success || parsed.data.image_id !== executor?.imageId || parsed.data.purpose !== purpose)
    failed("任务受理时的渲染环境或用途已变化，不能继续执行");
  return parsed.data;
}

export async function renderOriginal(
  executor: BlenderExecutor,
  model: Uint8Array,
  recipe: RenderRecipeContent,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const png = await executor.run(executor.imageId, model, new TextEncoder().encode(JSON.stringify(recipe)), signal);
  signal.throwIfAborted();
  const invalid = (detail: string) => new AppError("PRODUCTION_OUTPUT_INVALID", { detail });
  let decoded: ReturnType<typeof decodePng>;
  try {
    decoded = decodePng(png, { max_dimension: Math.max(recipe.width, recipe.height) });
  } catch (error) {
    if (error instanceof PngError) throw invalid("渲染结果不是完整的 PNG 图片");
    throw error;
  }
  const { width, height, data } = decoded;
  if (width !== recipe.width || height !== recipe.height) throw invalid("出图尺寸与配方不一致");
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
  purpose: Purpose,
  model: InputItem,
  recipe: InputItem,
  signal: AbortSignal,
) {
  const frozen = checkRenderEnvironment(executor, basis, purpose);
  if (!executor || model.sha256 !== frozen.model_sha256 || recipe.sha256 !== frozen.recipe_sha256)
    failed("三维输入摘要与受理记录不一致");
  const issues = modelAsset.validate_content?.(model.content, model.attributes);
  if (issues?.length) failed(issues.join("；"));
  const params = decodeRenderRecipe(recipe.content);
  if (params.purpose !== purpose) failed("配方用途不符");
  return renderOriginal(executor, model.content, params, signal);
}
