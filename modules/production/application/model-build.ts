import { isDeepStrictEqual } from "node:util";
import { AppError } from "@erp4/platform";
import type { ModelBuilderDeclaration } from "@erp4/sdk";
import { z } from "zod";
import type { BlenderExecutor } from "./ports.ts";

const Identity = z.strictObject({
  game_id: z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/),
  builder_id: z.string().regex(/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/),
  version: z.int().positive(),
  source_sha256: z.string().regex(/^[a-f0-9]{64}$/),
});
const BuildBasis = Identity.extend({
  image_id: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  params: z.record(z.string(), z.json()),
});

export function validateBuilder(game: string, builder: ModelBuilderDeclaration): void {
  Identity.parse({
    game_id: game,
    builder_id: builder.id,
    version: builder.version,
    source_sha256: builder.source_sha256,
  });
  if (
    builder.bake &&
    (!/^[A-Z][A-Z0-9_]{0,49}$/.test(builder.bake.operation) ||
      builder.bake.operation === "BUILD" ||
      typeof builder.bake.modelAttributes !== "function")
  )
    throw new Error("Invalid bake declaration");
  if (typeof builder.params !== "function") throw new Error("A model builder must map its execution parameters");
}

export function freezeBuild(
  executor: BlenderExecutor | undefined,
  game: string,
  builder: ModelBuilderDeclaration,
  params: Record<string, unknown>,
) {
  if (!executor)
    throw new AppError("VALIDATION_FAILED", { detail: "本机未配置 Blender 执行镜像，无法提交三维建模任务" });
  return BuildBasis.parse({
    game_id: game,
    builder_id: builder.id,
    version: builder.version,
    source_sha256: builder.source_sha256,
    image_id: executor.imageId,
    params: builder.params(params),
  });
}

/** 执行前与成功事务共用同一核验，不从最新环境替换历史依据。 */
export function checkBuildEnvironment(
  executor: BlenderExecutor | undefined,
  game: string,
  builder: ModelBuilderDeclaration,
  params: Record<string, unknown>,
  basis: unknown,
) {
  const parsed = BuildBasis.safeParse(basis);
  if (!executor || !parsed.success || !isDeepStrictEqual(parsed.data, freezeBuild(executor, game, builder, params)))
    throw new AppError("PRODUCTION_RENDER_FAILED", {
      detail: "任务受理时的建模来源、参数或执行环境已变化，不能继续执行",
    });
  return parsed.data;
}

export async function buildModel(
  executor: BlenderExecutor | undefined,
  game: string,
  builder: ModelBuilderDeclaration,
  params: Record<string, unknown>,
  basis: unknown,
  signal: AbortSignal,
): Promise<Uint8Array> {
  const frozen = checkBuildEnvironment(executor, game, builder, params, basis);
  if (!executor) throw new Error("Blender executor is not bound");
  signal.throwIfAborted();
  const input = {
    operation: builder.bake?.operation ?? "BUILD",
    game_id: frozen.game_id,
    builder_id: frozen.builder_id,
    version: frozen.version,
    source_sha256: frozen.source_sha256,
    params: frozen.params,
  };
  const result = await executor.run(
    frozen.image_id,
    new Uint8Array(),
    new TextEncoder().encode(JSON.stringify(input)),
    signal,
  );
  signal.throwIfAborted();
  return result;
}
