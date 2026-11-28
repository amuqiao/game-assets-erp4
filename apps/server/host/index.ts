// Composition root (ADR-0013 §2): every module and game listed explicitly, assembled in two phases, then the Job engine
// built from the assembled types and frozen. Processes (api, worker, migrate) and the offline OpenAPI export start here.
import { exampleGame } from "@erp4/game-example/module";
import { type AnyJobType, createJobEngine, type JobEngine, jobsModule, type QueueDeclaration } from "@erp4/jobs";
import { gamesModule } from "@erp4/mod-games/module";
import type { Audit, Database, Logger, ModuleBuild, ModuleJobType, PlatformServices } from "@erp4/platform";
import type { GameDeclaration } from "@erp4/sdk";
import { type Assembled, assemble, type HostModule } from "./assembly/assemble.ts";
import { hostModule } from "./assembly/host-module.ts";
import { gameJobTypes } from "./jobs/game-jobs.ts";
import { createJobsService, type JobsServiceHandle } from "./jobs/jobs-service.ts";

export const MODULES: readonly HostModule[] = [
  hostModule(jobsModule, "@erp4/jobs"),
  hostModule(gamesModule, "@erp4/mod-games/module"),
];

export const GAMES: readonly GameDeclaration[] = [exampleGame];

export interface Host {
  readonly assembled: Assembled;
  /** Every Job type the engine runs: module types, then game types adapted by the host. */
  readonly types: readonly AnyJobType[];
  readonly queues: readonly QueueDeclaration[];
  readonly jobs: JobsServiceHandle;
}

export interface HostOptions {
  readonly platform: PlatformServices;
  /** Parsed module settings by module name. */
  readonly settings: Readonly<Record<string, unknown>>;
  readonly modules?: readonly HostModule[];
  readonly games?: readonly GameDeclaration[];
}

/** The `jobs` module with the Job submission service attached (its package builds only the default queues). */
function withJobsService(module: HostModule, jobs: JobsServiceHandle): HostModule {
  if (module.module.name !== "jobs") return module;
  const declaration = module.module;
  return {
    ...module,
    module: { ...declaration, build: (ctx): ModuleBuild => ({ ...declaration.build(ctx), service: jobs.service }) },
  };
}

/** Module builds return engine Job types; the registry only types them by the fields assembly checks. */
function engineType(type: ModuleJobType): AnyJobType {
  if (!("execution" in type)) throw new Error(`Module Job type ${type.type} is not an engine Job type (defineJob)`);
  return type as AnyJobType;
}

/** Phases 1–2 and the game Job adapters; the engine is created afterwards by `createEngine`. */
export function assembleHost(options: HostOptions): Host {
  const jobs = createJobsService();
  const modules = (options.modules ?? MODULES).map((m) => withJobsService(m, jobs));
  const assembled = assemble({ modules, games: options.games ?? GAMES }, options);
  return {
    assembled,
    types: [...assembled.jobs.map((j) => engineType(j.value)), ...gameJobTypes(assembled.registry.games)],
    queues: assembled.queues.map((q) => q.value),
    jobs,
  };
}

export interface EngineOptions {
  readonly database: Database;
  readonly databaseUrl: string;
  readonly logger: Logger;
  readonly audit: Audit;
  readonly computeThreads: number;
  readonly applicationName?: string;
  readonly queuePollingMs?: number;
}

/** Creates the engine from every assembled type (its own registry check runs here) and binds the jobs service. */
export function createEngine(host: Host, options: EngineOptions): JobEngine {
  const engine = createJobEngine({
    database: options.database,
    databaseUrl: options.databaseUrl,
    errors: host.assembled.registry.errors,
    types: host.types,
    queues: host.queues,
    logger: options.logger,
    audit: options.audit,
    computeThreads: options.computeThreads,
    ...(options.applicationName === undefined ? {} : { applicationName: options.applicationName }),
    ...(options.queuePollingMs === undefined ? {} : { queuePollingMs: options.queuePollingMs }),
  });
  host.jobs.bind(engine, host.types);
  return engine;
}
