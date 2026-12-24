// The production module (ADR-0012 §1): the execution side of game Job types — production (items built through the
// items service), batch, selection, preference ranking — and composite and plain game types; evidence is bound and
// read through the images service (audio evidence is bound and pinned through the audio service). It has no tables and no routes (the Job interface is the platform's, in
// packages/jobs). The host takes `gameJobTypes()` from its service and registers them with the engine under their games.
import type { AudioService } from "@erp4/mod-audio";
import type { GamesService } from "@erp4/mod-games";
import type { ImagesService } from "@erp4/mod-images";
import type { ItemsService } from "@erp4/mod-items";
import { AppError, defineModule } from "@erp4/platform";
import { z } from "zod";
import { PRODUCTION_ERRORS } from "./contract/errors.ts";
import { PRODUCTION_MODULE_ID, type ProductionService } from "./contract/index.ts";
import { BlenderExecutionError, inspectImage, runBlender } from "./infrastructure/blender.ts";
import { builderImageChecker } from "./interface/config-checker.ts";
import { BATCH_QUEUE, gameJobTypes, MODEL_RENDER_QUEUE } from "./interface/game-jobs.ts";
import { modelRenderJob } from "./interface/model-jobs.ts";

async function render(...args: Parameters<typeof runBlender>) {
  try {
    return await runBlender(...args);
  } catch (error) {
    if (error instanceof BlenderExecutionError)
      throw new AppError("PRODUCTION_RENDER_FAILED", { detail: `隔离执行器未能完成三维计算（${error.code}）` });
    throw error;
  }
}

const imageSetting = z
  .string()
  .regex(/^sha256:[a-f0-9]{64}$/)
  .optional();

export const productionModule = defineModule({
  name: PRODUCTION_MODULE_ID,
  depends: ["jobs", "games", "items", "images", "audio"],
  errors: PRODUCTION_ERRORS,
  settings: z.strictObject({
    blender_image: imageSetting,
    bake_image: imageSetting,
    builder_images: z
      .string()
      .regex(/^[a-f0-9]{64}=sha256:[a-f0-9]{64}(,[a-f0-9]{64}=sha256:[a-f0-9]{64})*$/)
      .transform((value) => value.split(",").map((pair) => [pair.slice(0, 64), pair.slice(65)] as const))
      .refine(
        (entries) => new Set(entries.map(([digest]) => digest)).size === entries.length,
        "每份制作源码只允许一个镜像",
      )
      .transform((entries) => Object.fromEntries(entries))
      .optional(),
  }),
  build(ctx) {
    const imageId = ctx.settings.blender_image;
    const bake = ctx.settings.bake_image;
    const builders = ctx.settings.builder_images;
    const deps = {
      ...(builders === undefined
        ? {}
        : {
            builders: new Map(
              Object.entries(builders).map(([source, imageId]) => [
                source,
                { imageId, run: render, inspect: inspectImage },
              ]),
            ),
          }),
      ...(bake === undefined ? {} : { bake: { imageId: bake, run: render, inspect: inspectImage } }),
      ...(imageId === undefined ? {} : { blender: { imageId, run: render, inspect: inspectImage } }),
      items: ctx.use<ItemsService>("items"),
      images: ctx.use<ImagesService>("images"),
      audio: ctx.use<AudioService>("audio"),
      database: ctx.platform.database,
      registry: ctx.registry,
      games: ctx.use<GamesService>("games"),
    };
    const types = gameJobTypes(deps);
    const service: ProductionService = { gameJobTypes: () => types };
    return {
      service,
      jobs: [modelRenderJob(deps)],
      queues: [BATCH_QUEUE, MODEL_RENDER_QUEUE],
      configCheckers: [
        builderImageChecker({
          registry: ctx.registry,
          blender: deps.blender,
          bake: deps.bake,
          builders: deps.builders,
        }),
      ],
    };
  },
});
