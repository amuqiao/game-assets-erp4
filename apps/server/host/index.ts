// Composition root (ADR-0013 §2): every module and game listed explicitly. The Job engine is created first (modules
// receive it as the `jobs` service), the modules and games are assembled in two phases, then the engine gets every
// module Job type, every game Job type (adapted by the production module) and every queue, and is frozen. Processes (api, worker, migrate) and the offline OpenAPI export start
// here.
import { beadBusGame } from "@erp4/game-bead-bus/module";
import { cardLabGame } from "@erp4/game-card-lab/module";
import { exampleGame } from "@erp4/game-example/module";
import {
  type AnyJobType,
  createJobEngine,
  type JobEngine,
  jobInputHolders,
  jobRoutes,
  jobsModule,
  type QueueDeclaration,
} from "@erp4/jobs";
import { albumsModule } from "@erp4/mod-albums/module";
import { gamesModule } from "@erp4/mod-games/module";
import { type ImagesModuleOptions, imagesModule, imagesModuleWith } from "@erp4/mod-images/module";
import { itemsModule } from "@erp4/mod-items/module";
import { createPlayModule, type PlayAddresses, playModule } from "@erp4/mod-play/module";
import type { ProductionService } from "@erp4/mod-production";
import { productionModule } from "@erp4/mod-production/module";
import type { ModuleBuild, ModuleJobType, PlatformServices } from "@erp4/platform";
import type { GameDeclaration } from "@erp4/sdk";
import { type Assembled, assemble, type HostModule } from "./assembly/assemble.ts";
import { hostModule } from "./assembly/host-module.ts";
import { routeGroupProblems } from "./http/route-groups.ts";
import { jobsServiceOf } from "./jobs/jobs-service.ts";

/** The in-flight image sends each process binds the images module to. */
export { createImageSends } from "@erp4/mod-images/module";

export const MODULES: readonly HostModule[] = [
  hostModule(jobsModule, "@erp4/jobs"),
  hostModule(gamesModule, "@erp4/mod-games/module"),
  hostModule(itemsModule, "@erp4/mod-items/module"),
  hostModule(imagesModule, "@erp4/mod-images/module"),
  hostModule(productionModule, "@erp4/mod-production/module"),
  hostModule(albumsModule, "@erp4/mod-albums/module"),
  hostModule(playModule, "@erp4/mod-play/module"),
];

export const GAMES: readonly GameDeclaration[] = [exampleGame, cardLabGame, beadBusGame];

export interface Host {
  readonly assembled: Assembled;
  /** Every Job type the engine runs: module types, then game types adapted by the host. */
  readonly types: readonly AnyJobType[];
  readonly queues: readonly QueueDeclaration[];
  /** Frozen; the api process `connect`s it, the worker `launchWorker`s it. */
  readonly engine: JobEngine;
}

/** What the engine needs besides the platform services. */
export interface HostEngineOptions {
  readonly databaseUrl: string;
  readonly computeThreads: number;
  readonly applicationName?: string;
  readonly queuePollingMs?: number;
}

export interface HostOptions {
  readonly platform: PlatformServices;
  /** Parsed module settings by module name. */
  readonly settings: Readonly<Record<string, unknown>>;
  readonly engine: HostEngineOptions;
  /** The images module's process options: the OpenAI account (null when not configured) and the in-flight sends. */
  readonly images: ImagesModuleOptions;
  readonly modules?: readonly HostModule[];
  readonly games?: readonly GameDeclaration[];
  /** The player addresses play shares carry (ADR-0029 §3); only processes that serve play URLs bind them. */
  readonly play?: PlayAddresses;
}

/**
 * The `jobs` module bound to the engine (its package builds only the default queues): the jobs service, the `/jobs`
 * routes over every registered type (as Kiln's host mounts one `jobs_router`), and the reference checker that keeps
 * the inputs of unfinished Jobs from being deleted.
 */
function withEngine(module: HostModule, engine: JobEngine): HostModule {
  if (module.module.name !== "jobs") return module;
  const declaration = module.module;
  const service = jobsServiceOf(engine);
  return {
    ...module,
    module: {
      ...declaration,
      build: (ctx): ModuleBuild => ({
        ...declaration.build(ctx),
        service,
        routes: jobRoutes({ engine, database: ctx.platform.database, registry: ctx.registry }),
        referenceCheckers: [jobInputHolders(engine, "ITEM")],
      }),
    },
  };
}

/** The `play` module bound to the player addresses the api process knows (only it builds play URLs). */
function withPlayAddresses(module: HostModule, addresses: PlayAddresses | undefined): HostModule {
  if (module.module.name !== "play" || addresses === undefined) return module;
  return { ...module, module: createPlayModule(addresses) };
}

/** The images module bound to the process's options (ADR-0019 §2: the module reads no environment variable). */
function withImages(module: HostModule, images: ImagesModuleOptions): HostModule {
  return module.module.name === "images" ? { ...module, module: imagesModuleWith(images) } : module;
}

/** Module builds return engine Job types; the registry only types them by the fields assembly checks. */
function engineType(type: ModuleJobType): AnyJobType {
  if (!("execution" in type)) throw new Error(`Module Job type ${type.type} is not an engine Job type (defineJob)`);
  return type as AnyJobType;
}

/** The engine, phases 1–2, the game Job adapters, then the engine's registration and freeze (its registry check). */
export function assembleHost(options: HostOptions): Host {
  const { platform } = options;
  const engine = createJobEngine({
    database: platform.database,
    databaseUrl: options.engine.databaseUrl,
    logger: platform.logger,
    audit: platform.audit,
    storage: platform.storage,
    computeThreads: options.engine.computeThreads,
    ...(options.engine.applicationName === undefined ? {} : { applicationName: options.engine.applicationName }),
    ...(options.engine.queuePollingMs === undefined ? {} : { queuePollingMs: options.engine.queuePollingMs }),
  });
  const modules = (options.modules ?? MODULES).map((m) =>
    withImages(withPlayAddresses(withEngine(m, engine), options.play), options.images),
  );
  const assembled = assemble({ modules, games: options.games ?? GAMES }, options);
  // Route groups are the host's (ADR-0013 §3): every group known, its routes under its prefix, no other route under it.
  const groupProblems = routeGroupProblems(assembled.routes.map((r) => r.value));
  if (groupProblems.length > 0) throw new Error(`Route groups:\n${groupProblems.map((p) => `  - ${p}`).join("\n")}`);
  // Game types run through the production module's adapters, registered under their games (not as module types).
  const production = assembled.services.get("production") as ProductionService | undefined;
  if (production === undefined && assembled.registry.games.some((g) => g.jobs.length > 0))
    throw new Error("Games declare Job types but the production module, which runs them, is not assembled");
  const types = [...assembled.jobs.map((j) => engineType(j.value)), ...(production?.gameJobTypes() ?? [])];
  const queues = assembled.queues.map((q) => q.value);
  engine.register({ types, queues });
  engine.freeze(assembled.registry.errors);
  return { assembled, types, queues, engine };
}
