// The games module (ADR-0012 §1): read-only projection of the frozen registry (G1–G4, G9), game tools (G10–G11,
// ADR-0027 §8) and the product registrations with their lifecycle (ADR-0043): the start-up sync, the plan, the frozen
// check. Depends on `jobs` for the catalog of Job types the engine runs (G3 lists platform and game types).
import { defineModule } from "@erp4/platform";
import {
  completeEntry,
  type LifecycleDeps,
  listChanges,
  lockForApply,
  lockProducts,
  markApplying,
  readPlan,
  recompute,
  setImpact,
} from "./application/lifecycle.ts";
import type { JobCatalog } from "./application/ports.ts";
import { publicProductView } from "./application/projection.ts";
import { leftProducts } from "./application/queries.ts";
import { isSynced, syncProducts } from "./application/sync-products.ts";
import { GAMES_ERRORS } from "./contract/errors.ts";
import { GAMES_MODULE_ID, type GamesService } from "./contract/index.ts";
import { productRegistrations } from "./infrastructure/product-registrations.ts";
import { gamesRoutes } from "./interface/routes.ts";

export const gamesModule = defineModule({
  name: GAMES_MODULE_ID,
  depends: ["jobs"],
  errors: GAMES_ERRORS,
  build(ctx) {
    const registrations = productRegistrations();
    const lifecycle: LifecycleDeps = { registry: ctx.registry, registrations, audit: ctx.platform.audit };
    const service: GamesService = {
      syncProducts: (tx) =>
        syncProducts(tx, { games: ctx.registry.games, registrations, audit: ctx.platform.audit, now: new Date() }),
      staleGames: (tx) => isSynced(tx, { registrations }, ctx.registry.games),
      leftProducts: (tx, gameId) => leftProducts(tx, ctx.registry, registrations, gameId),
      lockProducts: (tx, gameId, ids) => lockProducts(tx, lifecycle, gameId, ids),
      declaredProduct: (gameId, productId) => {
        const product = ctx.registry.game(gameId)?.products.find((p) => p.id === productId);
        return product === undefined ? undefined : { ...publicProductView(product), pending: null };
      },
      readPlan: (tx, gameId) => readPlan(tx, lifecycle, gameId),
      recompute: (tx, gameId, recheck = []) => recompute(tx, lifecycle, gameId, recheck),
      setImpact: (tx, gameId, productId, impact) => setImpact(tx, lifecycle, gameId, productId, impact),
      markApplying: (tx, gameId, productId, jobId) => markApplying(tx, lifecycle, gameId, productId, jobId),
      lockForApply: (tx, gameId, productId) => lockForApply(tx, lifecycle, gameId, productId),
      completeEntry: (tx, gameId, entry, outcome) => completeEntry(tx, lifecycle, gameId, entry, outcome),
      listChanges: (tx, gameId, productId, query) => listChanges(tx, lifecycle, gameId, productId, query),
    };
    return {
      service,
      routes: gamesRoutes({
        registry: ctx.registry,
        database: ctx.platform.database,
        registrations,
        catalog: ctx.use<JobCatalog>("jobs"),
        logger: ctx.platform.logger,
      }),
    };
  },
});
