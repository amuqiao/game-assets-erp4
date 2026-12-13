// The products module (ADR-0012 §1, ADR-0043): the product lifecycle's orchestration above `games` (plan and
// registrations), `items` (the items' judging, writing and deleting), `albums` and `schedules` (the references to a
// product) and `jobs` (the confirmed change runs as the `products.apply` Job). No tables of its own. It routes the plan
// (G12), the confirmation (G13), the recheck (G14) and the change history (G15), and counts the plan's impact for the host.
import type { JobEngine } from "@erp4/jobs";
import type { AlbumsService } from "@erp4/mod-albums";
import type { GamesService } from "@erp4/mod-games";
import type { ItemsService } from "@erp4/mod-items";
import type { SchedulesService } from "@erp4/mod-schedules";
import { defineModule } from "@erp4/platform";
import type { ProductsDeps } from "./application/deps.ts";
import { countImpact } from "./application/impact.ts";
import { PRODUCTS_ERRORS } from "./contract/errors.ts";
import { PRODUCTS_MODULE_ID, type ProductsService } from "./contract/index.ts";
import { productsJobTypes } from "./interface/jobs.ts";
import { productsRoutes } from "./interface/routes.ts";

export const productsModule = defineModule<undefined, ProductsService>({
  name: PRODUCTS_MODULE_ID,
  depends: ["jobs", "games", "items", "albums", "schedules"],
  errors: PRODUCTS_ERRORS,
  build(ctx) {
    const deps: ProductsDeps = {
      games: ctx.use<GamesService>("games"),
      items: ctx.use<ItemsService>("items"),
      albums: ctx.use<AlbumsService>("albums"),
      schedules: ctx.use<SchedulesService>("schedules"),
      jobs: ctx.use<Pick<JobEngine, "admit" | "readJob" | "inputHolders" | "listJobs">>("jobs"),
      registry: ctx.registry,
      database: ctx.platform.database,
      audit: ctx.platform.audit,
    };
    const jobs = productsJobTypes(deps);
    return {
      routes: productsRoutes({ deps, database: ctx.platform.database }),
      jobs: jobs.types,
      queues: jobs.queues,
      service: { countImpact: (tx, gameId) => countImpact(tx, deps, gameId) },
    };
  },
});
