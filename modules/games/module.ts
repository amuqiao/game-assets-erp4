// The games module (ADR-0012 §1): read-only projection of the frozen registry (G1–G4, G9), game tools (G10–G11,
// ADR-0027 §8) and the start-up product sync.
// Depends on `jobs` for the catalog of Job types the engine runs (G3 lists platform and game types).
import { defineModule } from "@erp4/platform";
import type { JobCatalog } from "./application/ports.ts";
import { productDeclarationView } from "./application/projection.ts";
import { deactivatedProducts } from "./application/queries.ts";
import { syncProducts } from "./application/sync-products.ts";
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
    const service: GamesService = {
      syncProducts: (tx) => syncProducts(tx, { games: ctx.registry.games, registrations, now: new Date() }),
      deactivatedProducts: (tx, gameId) => deactivatedProducts(tx, ctx.registry, registrations, gameId),
      declaredProduct: (gameId, productId) => {
        const product = ctx.registry.game(gameId)?.products.find((p) => p.id === productId);
        return product === undefined ? undefined : { ...productDeclarationView(product), deactivated_at: null };
      },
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
