// Composition root (ADR-0013 §2): every module and game listed explicitly. The Job engine and the platform registries
// (references, trash kinds, configuration checkers) are created first — modules receive the engine as the `jobs`
// service and the registries through `ctx.platform` — then the modules and games are assembled in two phases, then the
// engine gets every module Job type, every game Job type (adapted by the production module), every queue and the
// scanners, and is frozen in the same place as the registries. Processes (api, worker, migrate) and the offline
// OpenAPI export start here.
import { fileURLToPath } from "node:url";
import { cardLabGame } from "@erp4/game-card-lab/module";
import { exampleGame } from "@erp4/game-example/module";
import { pixelBusGame } from "@erp4/game-pixel-bus/module";
import {
  type AnyJobType,
  createJobEngine,
  type JobEngine,
  jobInputHolders,
  jobRoutes,
  jobsModule,
  purgeFilesJob,
  purgeTicksJob,
  type QueueDeclaration,
} from "@erp4/jobs";
import { albumsModule } from "@erp4/mod-albums/module";
import { type AudioModuleOptions, audioModule, audioModuleWith } from "@erp4/mod-audio/module";
import { auditModule } from "@erp4/mod-audit/module";
import { gamesModule } from "@erp4/mod-games/module";
import { createClipMatcher, type ImagesModuleOptions, imagesModule, imagesModuleWith } from "@erp4/mod-images/module";
import { itemsModule } from "@erp4/mod-items/module";
import { createPlayModule, type PlayAddresses, playModule } from "@erp4/mod-play/module";
import type { ProductionService } from "@erp4/mod-production";
import { productionModule } from "@erp4/mod-production/module";
import { productsModule } from "@erp4/mod-products/module";
import type { SystemScheduleRow } from "@erp4/mod-schedules";
import { schedulesModule } from "@erp4/mod-schedules/module";
import { type TextsModuleOptions, textsModule, textsModuleWith } from "@erp4/mod-texts/module";
import { trashModule } from "@erp4/mod-trash/module";
import {
  type ConfigIssues,
  createPlatformRegistries,
  type ModuleBuild,
  type ModuleJobType,
  type PlatformBase,
} from "@erp4/platform";
import type { GameDeclaration } from "@erp4/sdk";
import { type Assembled, assemble, type HostModule } from "./assembly/assemble.ts";
import { hostModule } from "./assembly/host-module.ts";
import { AssemblyError } from "./assembly/problems.ts";
import { versionedGameJobs } from "./game-code.ts";
import { routeGroupProblems } from "./http/route-groups.ts";
import { jobsServiceOf } from "./jobs/jobs-service.ts";
import { maintenanceScanners, systemScheduleProblems, systemScheduleRows } from "./system-schedules.ts";

/** The in-flight audio sends each process binds the audio module to. */
export { createAudioSends, createFakeProvider as createFakeAudioProvider } from "@erp4/mod-audio/module";

/** The in-flight image sends each process binds the images module to. */
export { createFakeMatcher, createFakeProvider, createImageSends } from "@erp4/mod-images/module";

/**
 * The repository's `var/models/`: the local model files `./run.sh models` downloads (ADR-0019 §16). The processes bind
 * the images module to the CLIP matcher reading from here (loaded on the first `images.match`); tests bind a fake one.
 */
export const MODELS_DIR = fileURLToPath(new URL("../../../var/models/", import.meta.url));
export const clipMatcher = () => createClipMatcher({ root: MODELS_DIR });
/** The in-flight text requests the worker binds the texts module to (drained when it stops, ADR-0015 §8). */
export { createTextSends } from "@erp4/mod-texts/module";

export const MODULES: readonly HostModule[] = [
  hostModule(jobsModule, "@erp4/jobs"),
  hostModule(gamesModule, "@erp4/mod-games/module"),
  hostModule(itemsModule, "@erp4/mod-items/module"),
  hostModule(imagesModule, "@erp4/mod-images/module"),
  hostModule(audioModule, "@erp4/mod-audio/module"),
  hostModule(textsModule, "@erp4/mod-texts/module"),
  hostModule(productionModule, "@erp4/mod-production/module"),
  hostModule(productsModule, "@erp4/mod-products/module"),
  hostModule(albumsModule, "@erp4/mod-albums/module"),
  hostModule(playModule, "@erp4/mod-play/module"),
  hostModule(schedulesModule, "@erp4/mod-schedules/module"),
  hostModule(trashModule, "@erp4/mod-trash/module"),
  hostModule(auditModule, "@erp4/mod-audit/module"),
];

export const GAMES: readonly GameDeclaration[] = [exampleGame, cardLabGame, pixelBusGame];

export interface Host {
  readonly assembled: Assembled;
  /** Every Job type the engine runs: module types, then game types adapted by the host. */
  readonly types: readonly AnyJobType[];
  readonly queues: readonly QueueDeclaration[];
  /** Frozen; the api process `connect`s it, the worker `launchWorker`s it. */
  readonly engine: JobEngine;
  /** Every configuration checker, frozen with the engine (Y2). */
  readonly configIssues: ConfigIssues;
  /** The declared system schedules, expanded per game; the api's start-up task syncs them (ADR-0017 §1). */
  readonly systemSchedules: readonly SystemScheduleRow[];
}

/** What the engine needs besides the platform services. */
export interface HostEngineOptions {
  readonly databaseUrl: string;
  readonly computeThreads: number;
  readonly applicationName?: string;
  readonly queuePollingMs?: number;
  /** False leaves out the DBOS minute schedule (tests drive the minute task with `runMaintenance`). */
  readonly minuteSchedule?: boolean;
}

export interface HostOptions {
  /** What the process opened; the host adds the platform registries before handing it to modules. */
  readonly platform: PlatformBase;
  /** Parsed module settings by module name. */
  readonly settings: Readonly<Record<string, unknown>>;
  readonly engine: HostEngineOptions;
  /** The images module's process options: the OpenAI account (null when not configured) and the in-flight sends. */
  readonly images: ImagesModuleOptions;
  /** The audio module's process options: the Gemini account (null when not configured) and the in-flight sends. */
  readonly audio: AudioModuleOptions;
  /** The texts module's process options: the same OpenAI account (null when not configured). */
  readonly texts: TextsModuleOptions;
  readonly modules?: readonly HostModule[];
  readonly games?: readonly GameDeclaration[];
  /** 独立测试宿主允许显式注入内存游戏的版本。 */
  readonly gameVersion?: (id: string) => string;
  /** The player addresses play shares carry (ADR-0029 §3); only processes that serve play URLs bind them. */
  readonly play?: PlayAddresses;
}

/**
 * The `jobs` module bound to the engine (its package builds only the default queues): the jobs service, the `/jobs`
 * routes over every registered type (as Kiln's host mounts one `jobs_router`), and the reference checker that keeps
 * the inputs of unfinished Jobs from being deleted (static: it needs only the engine, created before assembly).
 */
function withEngine(module: HostModule, engine: JobEngine): HostModule {
  if (module.module.name !== "jobs") return module;
  const declaration = module.module;
  const service = jobsServiceOf(engine);
  return {
    ...module,
    module: {
      ...declaration,
      referenceCheckers: [...(declaration.referenceCheckers ?? []), jobInputHolders(engine, "ITEM")],
      build: (ctx): ModuleBuild => {
        const built = declaration.build(ctx);
        return {
          ...built,
          // The temporary-file cleanup wraps the engine's use case (its schedule is the module's own).
          jobs: [...(built.jobs ?? []), purgeFilesJob(engine), purgeTicksJob(engine)],
          gameData: [...(built.gameData ?? []), engine.gameData],
          service,
          routes: jobRoutes({
            engine,
            database: ctx.platform.database,
            registry: ctx.registry,
            errors: ctx.registry.errors,
          }),
        };
      },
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

/** The audio module bound to the process's options (ADR-0042 §7: the module reads no environment variable). */
function withAudio(module: HostModule, audio: AudioModuleOptions): HostModule {
  return module.module.name === "audio" ? { ...module, module: audioModuleWith(audio) } : module;
}

/** The texts module bound to the process's options (ADR-0019 §11: the module reads no environment variable). */
function withTexts(module: HostModule, texts: TextsModuleOptions): HostModule {
  return module.module.name === "texts" ? { ...module, module: textsModuleWith(texts) } : module;
}

/** Module builds return engine Job types; the registry only types them by the fields assembly checks. */
function engineType(type: ModuleJobType): AnyJobType {
  if (!("execution" in type)) throw new Error(`Module Job type ${type.type} is not an engine Job type (defineJob)`);
  return type as AnyJobType;
}

/**
 * The engine and the platform registries, phases 1–2, the game Job adapters, then the engine's registration and
 * freeze (its registry check) and the registries' freeze in the same place: nothing registered can be called before.
 */
export function assembleHost(options: HostOptions): Host {
  const registries = createPlatformRegistries();
  const platform = {
    ...options.platform,
    references: registries.references,
    trash: registries.trash,
    gameData: registries.gameData,
    upgradeContracts: registries.upgradeContracts,
  };
  const engine = createJobEngine({
    database: platform.database,
    databaseUrl: options.engine.databaseUrl,
    logger: platform.logger,
    audit: platform.audit,
    storage: platform.storage,
    computeThreads: options.engine.computeThreads,
    ...(options.engine.applicationName === undefined ? {} : { applicationName: options.engine.applicationName }),
    ...(options.engine.queuePollingMs === undefined ? {} : { queuePollingMs: options.engine.queuePollingMs }),
    ...(options.engine.minuteSchedule === undefined ? {} : { minuteSchedule: options.engine.minuteSchedule }),
  });
  const modules = (options.modules ?? MODULES).map((m) =>
    withTexts(
      withAudio(withImages(withPlayAddresses(withEngine(m, engine), options.play), options.images), options.audio),
      options.texts,
    ),
  );
  const assembled = assemble({ modules, games: options.games ?? GAMES }, { platform, settings: options.settings });
  const scheduleProblems = systemScheduleProblems(assembled);
  if (scheduleProblems.length > 0) throw new AssemblyError(scheduleProblems);
  // Route groups are the host's (ADR-0013 §3): every group known, its routes under its prefix, no other route under it.
  const groupProblems = routeGroupProblems(assembled.routes.map((r) => r.value));
  if (groupProblems.length > 0) throw new Error(`Route groups:\n${groupProblems.map((p) => `  - ${p}`).join("\n")}`);
  // Game types run through the production module's adapters, registered under their games (not as module types).
  const production = assembled.services.get("production") as ProductionService | undefined;
  if (production === undefined && assembled.registry.games.some((g) => g.jobs.length > 0))
    throw new Error("Games declare Job types but the production module, which runs them, is not assembled");
  const types = [
    ...assembled.jobs.map((j) => engineType(j.value)),
    ...versionedGameJobs(assembled.registry.games, production?.gameJobTypes() ?? [], options.gameVersion),
  ];
  const queues = assembled.queues.map((q) => q.value);
  // The schedules scan runs in the engine's minute task (ADR-0014 §7, ADR-0017 §1).
  engine.register({ types, queues, scanners: maintenanceScanners(assembled) });
  engine.freeze(assembled.registry.errors);
  registries.freeze({
    referenceCheckers: assembled.referenceCheckers.map((c) => c.value),
    trashKinds: assembled.trashKinds.map((t) => t.value),
    configCheckers: assembled.configCheckers.map((c) => c.value),
    gameData: assembled.gameData.map((g) => g.value),
    upgradeContracts: assembled.upgradeContracts.map((c) => c.value),
  });
  return {
    assembled,
    types,
    queues,
    engine,
    configIssues: registries.configIssues,
    systemSchedules: systemScheduleRows(assembled),
  };
}
