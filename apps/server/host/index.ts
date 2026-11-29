// Composition root (ADR-0013 §2): every module and game listed explicitly. The Job engine is created first (modules
// receive it as the `jobs` service), the modules and games are assembled in two phases, then the engine gets every
// assembled Job type and queue and is frozen. Processes (api, worker, migrate) and the offline OpenAPI export start
// here.
import { exampleGame } from "@erp4/game-example/module";
import { type AnyJobType, createJobEngine, type JobEngine, jobsModule, type QueueDeclaration } from "@erp4/jobs";
import { gamesModule } from "@erp4/mod-games/module";
import { itemsModule } from "@erp4/mod-items/module";
import { productionModule } from "@erp4/mod-production/module";
import type { ModuleBuild, ModuleJobType, PlatformServices } from "@erp4/platform";
import type { GameDeclaration } from "@erp4/sdk";
import { type Assembled, assemble, type HostModule } from "./assembly/assemble.ts";
import { hostModule } from "./assembly/host-module.ts";
import { gameJobTypes } from "./jobs/game-jobs.ts";
import { jobsServiceOf } from "./jobs/jobs-service.ts";

export const MODULES: readonly HostModule[] = [
  hostModule(jobsModule, "@erp4/jobs"),
  hostModule(gamesModule, "@erp4/mod-games/module"),
  hostModule(itemsModule, "@erp4/mod-items/module"),
  hostModule(productionModule, "@erp4/mod-production/module"),
];

export const GAMES: readonly GameDeclaration[] = [exampleGame];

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
  readonly modules?: readonly HostModule[];
  readonly games?: readonly GameDeclaration[];
}

/** The `jobs` module with the Job submission service attached (its package builds only the default queues). */
function withJobsService(module: HostModule, engine: JobEngine): HostModule {
  if (module.module.name !== "jobs") return module;
  const declaration = module.module;
  const service = jobsServiceOf(engine);
  return {
    ...module,
    module: { ...declaration, build: (ctx): ModuleBuild => ({ ...declaration.build(ctx), service }) },
  };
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
    computeThreads: options.engine.computeThreads,
    ...(options.engine.applicationName === undefined ? {} : { applicationName: options.engine.applicationName }),
    ...(options.engine.queuePollingMs === undefined ? {} : { queuePollingMs: options.engine.queuePollingMs }),
  });
  const modules = (options.modules ?? MODULES).map((m) => withJobsService(m, engine));
  const assembled = assemble({ modules, games: options.games ?? GAMES }, options);
  const types = [...assembled.jobs.map((j) => engineType(j.value)), ...gameJobTypes(assembled.registry.games)];
  const queues = assembled.queues.map((q) => q.value);
  engine.register({ types, queues });
  engine.freeze(assembled.registry.errors);
  return { assembled, types, queues, engine };
}
