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
import { registerGames } from "./application/register-games.ts";
import type { RetireDeps, RetireJobs } from "./application/retirement.ts";
import { isSynced, syncProducts } from "./application/sync-products.ts";
import { submitUpgrades, type UpgradeDeps } from "./application/upgrades.ts";
import { GAMES_ERRORS } from "./contract/errors.ts";
import { GAMES_MODULE_ID, type GamesService } from "./contract/index.ts";
import { gamesGameData } from "./infrastructure/game-data.ts";
import { gameRegistrations, upgradeLedger } from "./infrastructure/game-registrations.ts";
import { productRegistrations } from "./infrastructure/product-registrations.ts";
import { residueScan } from "./infrastructure/residue.ts";
import { gamesJobTypes } from "./interface/lifecycle-jobs.ts";
import { retirementRoutes } from "./interface/retirement-routes.ts";
import { gamesRoutes } from "./interface/routes.ts";

export const gamesModule = defineModule({
  name: GAMES_MODULE_ID,
  depends: ["jobs"],
  errors: GAMES_ERRORS,
  build(ctx) {
    const registrations = productRegistrations();
    const lifecycle: LifecycleDeps = { registry: ctx.registry, registrations, audit: ctx.platform.audit };
    const jobs = ctx.use<JobCatalog & RetireJobs & UpgradeDeps["jobs"]>("jobs");
    const games = gameRegistrations();
    const retire: RetireDeps = {
      registry: ctx.registry,
      database: ctx.platform.database,
      games,
      gameData: ctx.platform.gameData,
      residue: residueScan(ctx.platform.storage),
      jobs,
      audit: ctx.platform.audit,
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      poll_ms: 1000,
      wait_ms: 10 * 60 * 1000,
    };
    const upgrade: UpgradeDeps = {
      registry: ctx.registry,
      ledger: upgradeLedger(),
      registrations,
      jobs,
      contracts: ctx.platform.upgradeContracts,
      now: () => new Date(),
    };
    const lifecycleJobs = gamesJobTypes({ retire, upgrade });
    const service: GamesService = {
      registerGames: (tx) => registerGames(tx, { registry: ctx.registry, games, jobs }, new Date()),
      submitUpgrades: (tx) => submitUpgrades(tx, upgrade),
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
      routes: [
        ...gamesRoutes({
          registry: ctx.registry,
          database: ctx.platform.database,
          registrations,
          catalog: jobs,
          logger: ctx.platform.logger,
        }),
        ...retirementRoutes({ ...retire, database: ctx.platform.database }),
      ],
      jobs: lifecycleJobs.types,
      queues: lifecycleJobs.queues,
      gameData: [gamesGameData()],
    };
  },
});
