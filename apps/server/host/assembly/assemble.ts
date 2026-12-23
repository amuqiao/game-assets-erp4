// Two-phase assembly (ADR-0013 §2, §4). Phase 1 collects every module's static declaration and every game, validates
// them together and freezes the registry; phase 2 builds modules in `depends` order and validates what they return.
// Each phase reports all of its problems at once; phase 2 only runs on a valid phase 1.
import {
  type AnyModuleDeclaration,
  type ConfigChecker,
  createErrorRegistry,
  type ErrorDefinition,
  errorDefinitionProblems,
  type FrozenRegistry,
  type GameData,
  gameDataProblems,
  type ModuleBuild,
  type ModuleJobType,
  type ModuleQueue,
  type ModuleRoute,
  type ModuleSchedule,
  PLATFORM_ERRORS,
  type PlatformServices,
  type ReferenceChecker,
  type TrashKind,
  type UpgradeContract,
} from "@erp4/platform";
import { type GameDeclaration, gameErrorPrefix } from "@erp4/sdk";
import { CRON_5_FIELDS, isPositiveInteger, JOB_TYPE, Problems, SNAKE } from "./problems.ts";
import { checkGame } from "./validate-game.ts";

/** A module as the host lists it: the declaration plus where its package.json says it depends. */
export interface HostModule {
  readonly module: AnyModuleDeclaration;
  readonly packageName: string;
  /** Workspace package names from its package.json `dependencies`. */
  readonly packageDependencies: readonly string[];
}

export interface AssemblyInput {
  readonly modules: readonly HostModule[];
  readonly games: readonly GameDeclaration[];
}

/**
 * The foundation package every module depends on; a module hosted in it (none yet) is listed in `depends` explicitly
 * and not inferred from package.json.
 */
const FOUNDATION_PACKAGES = new Set(["@erp4/platform"]);

export interface Collected {
  readonly registry: FrozenRegistry;
  /** Modules in build order (dependencies first). */
  readonly order: readonly HostModule[];
}

interface OwnedError {
  readonly owner: string;
  readonly definition: ErrorDefinition;
}

/** Kahn's algorithm: dependencies first, ties by name (only called on an acyclic graph). */
function buildOrder(modules: readonly HostModule[]): HostModule[] {
  const byName = new Map(modules.map((m) => [m.module.name, m]));
  const pending = new Map(modules.map((m) => [m.module.name, new Set(m.module.depends.filter((d) => byName.has(d)))]));
  const order: HostModule[] = [];
  let ready = [...pending].filter(([, deps]) => deps.size === 0).map(([name]) => name);
  while (ready.length > 0) {
    const name = ready.shift() as string;
    pending.delete(name);
    order.push(byName.get(name) as HostModule);
    const next: string[] = [];
    for (const [other, deps] of pending) if (deps.delete(name) && deps.size === 0) next.push(other);
    ready = [...ready, ...next.sort()];
  }
  return order;
}

function checkModules(problems: Problems, modules: readonly HostModule[]): void {
  problems.duplicates("modules", "module name", modules, (m) => m.module.name);
  const names = new Set(modules.map((m) => m.module.name));
  const packageOf = new Map(modules.map((m) => [m.module.name, m.packageName]));
  for (const { module, packageName, packageDependencies } of modules) {
    const at = `module ${module.name}`;
    if (!SNAKE.test(module.name)) problems.add(at, "name must be lower snake_case");
    problems.duplicates(at, "dependency", module.depends, (d) => d);
    for (const dependency of module.depends) {
      if (dependency === module.name) problems.add(at, "depends on itself");
      else if (!names.has(dependency)) problems.add(at, `depends on unknown module "${dependency}"`);
      else if (!packageDependencies.includes(packageOf.get(dependency) as string))
        problems.add(at, `depends on ${dependency} but package.json does not list ${packageOf.get(dependency)}`);
    }
    for (const other of modules) {
      const otherPackage = other.packageName;
      if (otherPackage === packageName || FOUNDATION_PACKAGES.has(otherPackage)) continue;
      if (packageDependencies.includes(otherPackage) && !module.depends.includes(other.module.name))
        problems.add(at, `package.json lists ${otherPackage} but depends does not name ${other.module.name}`);
    }
  }
  const cyclic = cycleMembers(
    new Map(modules.map((m) => [m.module.name, m.module.depends.filter((d) => d !== m.module.name)])),
  );
  if (cyclic.length > 0) problems.add("modules", `dependency cycle among ${cyclic.join(", ")}`);
}

function checkErrors(problems: Problems, owned: readonly OwnedError[], games: readonly GameDeclaration[]): void {
  const owners = new Map<string, string>();
  const prefixes = games.map((g) => gameErrorPrefix(g.id));
  for (const { owner, definition } of owned) {
    const first = owners.get(definition.code);
    if (first !== undefined) problems.add(owner, `error code ${definition.code} is already registered by ${first}`);
    else owners.set(definition.code, owner);
    if (owner.startsWith("game ")) continue; // a game's own codes are checked with the game
    for (const problem of errorDefinitionProblems(definition)) problems.add(owner, problem);
    const prefix = prefixes.find((p) => definition.code.startsWith(`${p}_`));
    if (prefix !== undefined) problems.add(owner, `error code ${definition.code} uses game prefix ${prefix}_`);
  }
  // 游戏前缀不得等于平台或模块错误码的首段（如游戏 id `game` 的 `GAME_` 与 `GAME_NOT_FOUND` 同段，前端按前缀归属会混淆）。
  const heads = new Set(
    owned.filter((o) => !o.owner.startsWith("game ")).map((o) => o.definition.code.split("_")[0] as string),
  );
  for (const game of games) {
    const prefix = gameErrorPrefix(game.id);
    if (heads.has(prefix))
      problems.add(`game ${game.id}`, `error code prefix ${prefix}_ equals the first segment of platform error codes`);
  }
}

/** Phase 1: validates every static declaration together and freezes the registry; throws `AssemblyError`. */
export function collect(input: AssemblyInput): Collected {
  const problems = new Problems();
  checkModules(problems, input.modules);
  problems.duplicates("games", "game id", input.games, (g) => g.id);

  const owned: OwnedError[] = [
    ...PLATFORM_ERRORS.map((definition) => ({ owner: "platform", definition })),
    ...input.modules.flatMap(({ module }) =>
      (module.errors ?? []).map((definition) => ({ owner: `module ${module.name}`, definition })),
    ),
    ...input.games.flatMap((game) =>
      (game.errors ?? []).map((definition) => ({ owner: `game ${game.id}`, definition })),
    ),
  ];
  checkErrors(problems, owned, input.games);

  const context = {
    moduleNames: new Set(input.modules.map((m) => m.module.name)),
    errorCodes: new Set(owned.map((o) => o.definition.code)),
  };
  for (const game of input.games) checkGame(problems, game, context);
  problems.throwIfAny();

  const games = Object.freeze([...input.games]);
  const byId = new Map(games.map((g) => [g.id, g]));
  const registry: FrozenRegistry = Object.freeze({
    games,
    game: (id: string) => byId.get(id),
    errors: createErrorRegistry(owned.map((o) => o.definition)),
  });
  return { registry, order: buildOrder(input.modules) };
}

export interface Owned<T> {
  /** The registering module as messages name it (`module <name>`). */
  readonly owner: string;
  /** The registering module's name. */
  readonly module: string;
  readonly value: T;
}

export interface Assembled {
  readonly registry: FrozenRegistry;
  readonly services: ReadonlyMap<string, unknown>;
  readonly routes: readonly Owned<ModuleRoute>[];
  readonly jobs: readonly Owned<ModuleJobType>[];
  readonly queues: readonly Owned<ModuleQueue>[];
  readonly schedules: readonly Owned<ModuleSchedule>[];
  readonly referenceCheckers: readonly Owned<ReferenceChecker>[];
  readonly trashKinds: readonly Owned<TrashKind>[];
  readonly configCheckers: readonly Owned<ConfigChecker>[];
  readonly gameData: readonly Owned<GameData>[];
  readonly upgradeContracts: readonly Owned<UpgradeContract>[];
}

export interface BuildInput {
  readonly platform: PlatformServices;
  /** Parsed module settings by module name (`loadConfig(...).modules`). */
  readonly settings: Readonly<Record<string, unknown>>;
}

function routeKeys(route: ModuleRoute): string[] {
  const methods = Array.isArray(route.method) ? route.method : [route.method];
  return methods.map((method) => `${String(method).toUpperCase()} ${route.url}`);
}

function checkBuilds(
  problems: Problems,
  registry: FrozenRegistry,
  assembled: Omit<Assembled, "registry" | "services">,
): void {
  const routes = assembled.routes.flatMap((r) => routeKeys(r.value).map((key) => ({ owner: r.owner, key })));
  problems.duplicates("routes", "route", routes, (r) => r.key);

  problems.duplicates("queues", "queue", assembled.queues, (q) => q.value.name);
  for (const { owner, value: queue } of assembled.queues) {
    for (const field of ["globalConcurrency", "workerConcurrency", "partitionConcurrency"] as const)
      if (queue[field] !== undefined && !isPositiveInteger(queue[field]))
        problems.add(owner, `queue ${queue.name}: ${field} must be a positive integer`);
    if (
      queue.rateLimit !== undefined &&
      (!isPositiveInteger(queue.rateLimit.limitPerPeriod) || !(queue.rateLimit.periodSec > 0))
    )
      problems.add(owner, `queue ${queue.name}: rateLimit needs a positive limit and period`);
  }
  const queueNames = new Set(assembled.queues.map((q) => q.value.name));

  const gameTypes = registry.games.flatMap((game) =>
    game.jobs.map((job) => ({ owner: `game ${game.id}`, type: job.type })),
  );
  const allTypes = [...assembled.jobs.map((j) => ({ owner: j.owner, type: j.value.type })), ...gameTypes];
  const typeNames = new Set(allTypes.map((t) => t.type));
  const firstOwner = new Map<string, string>();
  for (const { owner, type } of allTypes) {
    const first = firstOwner.get(type);
    if (first !== undefined && first !== owner)
      problems.add(owner, `job type ${type} is already registered by ${first}`);
    else firstOwner.set(type, owner);
  }
  for (const { owner, value: job } of assembled.jobs) {
    const module = owner.slice("module ".length);
    if (!JOB_TYPE.test(job.type) || !job.type.startsWith(`${module}.`))
      problems.add(owner, `job type ${job.type} must be named ${module}.<name>`);
    if (!queueNames.has(job.queue)) problems.add(owner, `job type ${job.type} uses undeclared queue ${job.queue}`);
    for (const code of job.errors)
      if (registry.errors.get(code) === undefined)
        problems.add(owner, `job type ${job.type}: error code ${code} is not registered`);
    for (const child of job.childTypes ?? [])
      if (!typeNames.has(child)) problems.add(owner, `job type ${job.type}: child type ${child} is not registered`);
  }
  for (const game of registry.games)
    for (const job of game.jobs) {
      const at = `game ${game.id} job "${job.type}"`;
      if (job.queue !== undefined && !queueNames.has(job.queue)) problems.add(at, `uses undeclared queue ${job.queue}`);
      if (job.kind !== "BATCH" && job.execution === "ORCHESTRATED")
        for (const child of job.child_types)
          if (!typeNames.has(child)) problems.add(at, `child type ${child} is not registered`);
    }

  const objectActions = new Set(
    assembled.jobs.filter((j) => j.value.kind === "OBJECT_ACTION").map((j) => j.value.type),
  );
  for (const { owner, value: schedule } of assembled.schedules) {
    if (!SNAKE.test(schedule.key)) problems.add(owner, `schedule key ${schedule.key} must be snake_case`);
    if (!CRON_5_FIELDS.test(schedule.cron)) problems.add(owner, `schedule ${schedule.key}: cron must have five fields`);
    if (!typeNames.has(schedule.job.type))
      problems.add(owner, `schedule ${schedule.key}: job type ${schedule.job.type} is not registered`);
    // An object action runs only through its object's endpoint (ADR-0013 §4, ADR-0017 §1).
    if (objectActions.has(schedule.job.type))
      problems.add(owner, `schedule ${schedule.key}: job type ${schedule.job.type} is an object action`);
  }
  problems.duplicates("schedules", "schedule", assembled.schedules, (s) => `${s.owner}/${s.value.key}`);

  problems.duplicates("trash", "trash kind", assembled.trashKinds, (t) => t.value.kind);
  const kinds = new Map(assembled.trashKinds.map((t) => [t.value.kind, t.value.restoreAfter]));
  for (const { owner, value } of assembled.trashKinds)
    for (const before of value.restoreAfter)
      if (!kinds.has(before)) problems.add(owner, `trash kind ${value.kind} restores after unknown kind ${before}`);
  const cyclic = cycleMembers(kinds);
  if (cyclic.length > 0) problems.add("trash", `restoreAfter has a cycle among ${cyclic.join(", ")}`);

  problems.duplicates("config checkers", "config checker", assembled.configCheckers, (c) => c.value.code);
  for (const { owner, value } of assembled.configCheckers)
    if (registry.errors.get(value.code) === undefined)
      problems.add(owner, `config checker code ${value.code} is not a registered error code`);

  for (const { owner, module, value } of assembled.gameData)
    if (value.owner !== module) problems.add(owner, `game data is registered under owner ${value.owner}`);
  for (const problem of gameDataProblems(assembled.gameData.map((g) => g.value))) problems.add("game data", problem);
  problems.duplicates("upgrade contracts", "upgrade contract", assembled.upgradeContracts, (c) => c.value.name);
}

/** Names that reach themselves through `edges` (members of a cycle, not the ones merely blocked by it), sorted. */
function cycleMembers(edges: ReadonlyMap<string, readonly string[]>): string[] {
  const reaches = (from: string, target: string, seen = new Set<string>()): boolean => {
    for (const next of edges.get(from) ?? []) {
      if (next === target) return true;
      if (!seen.has(next)) {
        seen.add(next);
        if (reaches(next, target, seen)) return true;
      }
    }
    return false;
  };
  return [...edges.keys()].filter((name) => reaches(name, name)).sort();
}

/** Phase 2: builds modules in order, each seeing only the services of the modules it depends on; throws `AssemblyError`. */
export function build(collected: Collected, input: BuildInput): Assembled {
  const services = new Map<string, unknown>();
  const parts = {
    routes: [] as Owned<ModuleRoute>[],
    jobs: [] as Owned<ModuleJobType>[],
    queues: [] as Owned<ModuleQueue>[],
    schedules: [] as Owned<ModuleSchedule>[],
    trashKinds: [] as Owned<TrashKind>[],
    configCheckers: [] as Owned<ConfigChecker>[],
    gameData: [] as Owned<GameData>[],
    upgradeContracts: [] as Owned<UpgradeContract>[],
  };
  // Reference checkers are static (phase 1): listed in build order with the rest.
  const referenceCheckers: Owned<ReferenceChecker>[] = collected.order.flatMap(({ module }) =>
    (module.referenceCheckers ?? []).map((value) => ({ owner: `module ${module.name}`, module: module.name, value })),
  );
  for (const { module } of collected.order) {
    const owner = `module ${module.name}`;
    if (module.settings !== undefined && !(module.name in input.settings))
      throw new Error(`${owner} declares settings but none were loaded for it`);
    const result: ModuleBuild = module.build({
      registry: collected.registry,
      platform: input.platform,
      settings: input.settings[module.name] as never,
      use<T>(name: string): T {
        if (!module.depends.includes(name)) throw new Error(`${owner} uses ${name}, which is not in its depends`);
        if (!services.has(name)) throw new Error(`${owner} uses ${name}, which provides no service`);
        return services.get(name) as T;
      },
    });
    if (result.service !== undefined) services.set(module.name, result.service);
    for (const key of Object.keys(parts) as (keyof typeof parts)[])
      for (const value of result[key] ?? [])
        (parts[key] as Owned<unknown>[]).push({ owner, module: module.name, value });
  }
  const problems = new Problems();
  checkBuilds(problems, collected.registry, { ...parts, referenceCheckers });
  problems.throwIfAny();
  return { registry: collected.registry, services, ...parts, referenceCheckers };
}

export function assemble(input: AssemblyInput, buildInput: BuildInput): Assembled {
  return build(collect(input), buildInput);
}
