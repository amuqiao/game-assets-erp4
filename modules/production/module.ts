// The production module (ADR-0012 §1): the execution side of game Job types — production (items built through the
// items service), batch, selection, preference ranking — and composite and plain game types; evidence is bound and
// read through the images service (audio evidence is bound and pinned through the audio service). It has no tables and no routes (the Job interface is the platform's, in
// packages/jobs). The host takes `gameJobTypes()` from its service and registers them with the engine under their games.
import type { AudioService } from "@erp4/mod-audio";
import type { GamesService } from "@erp4/mod-games";
import type { ImagesService } from "@erp4/mod-images";
import type { ItemsService } from "@erp4/mod-items";
import { defineModule } from "@erp4/platform";
import { PRODUCTION_ERRORS } from "./contract/errors.ts";
import { PRODUCTION_MODULE_ID, type ProductionService } from "./contract/index.ts";
import { BATCH_QUEUE, gameJobTypes } from "./interface/game-jobs.ts";

export const productionModule = defineModule({
  name: PRODUCTION_MODULE_ID,
  depends: ["jobs", "games", "items", "images", "audio"],
  errors: PRODUCTION_ERRORS,
  build(ctx) {
    const types = gameJobTypes({
      items: ctx.use<ItemsService>("items"),
      images: ctx.use<ImagesService>("images"),
      audio: ctx.use<AudioService>("audio"),
      database: ctx.platform.database,
      registry: ctx.registry,
      games: ctx.use<GamesService>("games"),
    });
    const service: ProductionService = { gameJobTypes: () => types };
    return { service, queues: [BATCH_QUEUE] };
  },
});
