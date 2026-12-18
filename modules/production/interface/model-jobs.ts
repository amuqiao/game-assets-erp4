import { isDeepStrictEqual } from "node:util";
// 模型出图只生成持久渲染记录，游戏转皮肤继续经过生产合同。
import { defineJob } from "@erp4/jobs";
import { AppError, sha256Hex } from "@erp4/platform";
import { RenderRecipeContent } from "@erp4/sdk";
import { z } from "zod";
import { lockItemRefs } from "../application/admit.ts";
import { checkRenderEnvironment, freezeRender, renderBound } from "../application/model-render.ts";
import type { ProductionDeps } from "../application/ports.ts";
import { readInputItem } from "../application/read-input.ts";
import { MODEL_RENDER_QUEUE } from "./game-jobs.ts";

const Params = z.strictObject({
  model: z
    .uuid()
    .transform((x) => x.toLowerCase())
    .meta({ title: "三维模型" }),
  name: z.string().trim().min(1).max(120).meta({ title: "渲染名称" }),
  recipe: RenderRecipeContent,
});
const Blob = z.strictObject({ sha256: z.string(), size_bytes: z.int().min(0), media_type: z.string() });
const Stored = z.strictObject({ render_id: z.string(), content: Blob, created_at: z.string() });
function gameOf(value: string | null) {
  if (value === null) throw new AppError("VALIDATION_FAILED", { detail: "模型渲染需要指定游戏" });
  return value;
}
export function modelRenderJob(deps: ProductionDeps) {
  return defineJob({
    type: "production.render_model",
    title: "模型渲染",
    description: "用固定 Blender 环境生成模型的单张持久视角图",
    visibility: "PUBLIC",
    kind: "PLAIN",
    execution: "LEAF",
    params: Params,
    result: z.strictObject({ render_id: z.string() }),
    queue: MODEL_RENDER_QUEUE.name,
    timeout_ms: 160000,
    errors: [
      "PRODUCTION_RENDER_FAILED",
      "PRODUCTION_OUTPUT_INVALID",
      "ITEM_CONTENT_MISSING",
      "ITEM_DELETED",
      "PRODUCT_FROZEN",
      "VALIDATION_FAILED",
      "JOB_INPUT_MISSING",
    ],
    admit: async (tx, request) => {
      const game = gameOf(request.game_id),
        model = request.params.model;
      const inputs = await lockItemRefs(
        tx,
        deps,
        game,
        [{ kind: "ITEM", id: model, key: "model", pointer: "/model", product: "model_asset" }],
        (r) => `/params${r.pointer}`,
      );
      const [fact] = await deps.items.facts(tx, game, [model]);
      if (!fact) throw new AppError("JOB_INPUT_MISSING");
      return {
        inputs,
        basis: { model_render: freezeRender(deps.blender, fact.content.sha256, request.params.recipe) },
      };
    },
    execute: async (ctx, p): Promise<z.output<typeof Stored>> => {
      const result = await renderBound(
        deps.blender,
        ctx.basis.model_render,
        await readInputItem(deps, gameOf(ctx.game_id), p.model),
        ctx.signal,
      );
      const hash = sha256Hex(result.png);
      await deps.database.transaction((tx) =>
        deps.items.registerBlob(tx, { sha256: hash, size_bytes: result.png.byteLength }),
      );
      const content = await deps.items.putBlob(result.png, "image/png");
      ctx.signal.throwIfAborted();
      return { render_id: ctx.job_id, content, created_at: ctx.now().toISOString() };
    },
    commit: async (tx, success) => {
      const frozen = checkRenderEnvironment(deps.blender, success.basis.model_render),
        game = gameOf(success.game_id),
        stored = Stored.parse(success.result);
      if (stored.render_id !== success.job_id)
        throw new AppError("PRODUCTION_OUTPUT_INVALID", { detail: "渲染记录与任务不一致" });
      if (!isDeepStrictEqual(frozen.recipe, success.params.recipe))
        throw new AppError("PRODUCTION_OUTPUT_INVALID", { detail: "渲染参数与受理记录不一致" });
      await deps.items.saveRender(tx, game, {
        id: success.job_id,
        model_id: success.params.model,
        name: success.params.name,
        recipe: frozen.recipe,
        model_sha256: frozen.model_sha256,
        image_id: frozen.image_id,
        content: stored.content,
        created_at: stored.created_at,
      });
      return { result: { render_id: success.job_id } };
    },
  });
}
