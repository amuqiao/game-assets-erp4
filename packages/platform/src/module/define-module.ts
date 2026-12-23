// Module registration (ADR-0013 §2–§3): a module is a value; `build(ctx)` wires its parts with Pure DI and returns
// immutable registrations. Two-phase assembly lives in apps/server/host: (1) collect every module's static fields and
// every game's `defineGame`, validate and freeze; (2) build modules in `depends` order, each receiving the services of
// the modules it depends on. No late lookups: a cycle means the boundary is wrong.
import type { GameDeclaration } from "@erp4/sdk";
import type { RouteOptions } from "fastify";
import type { z } from "zod";
import type { Audit } from "../audit/audit.ts";
import type { Database } from "../db/database.ts";
import type { Tx } from "../db/tx.ts";
import type { ErrorDefinition } from "../errors/definition.ts";
import type { ErrorRegistry } from "../errors/registry.ts";
import type { Logger } from "../logging/logger.ts";
import type { ObjectKind, Scope } from "../shared/enums.ts";
import type { ActionState, ObjectRef } from "../shared/schemas.ts";
import type { ObjectStorage } from "../storage/object-storage.ts";
import type { GameData, GameDataRegistry } from "./game-data.ts";

/**
 * A route the module serves; the host registers it on the api listener (OpenAPI comes from its zod schemas). A route
 * with a `group` goes into that group's encapsulated scope with its dedicated prefix and the plugins only the group
 * needs (ADR-0013 §3: `play-gateway` and its CORS); without one it is registered on the root scope.
 */
export type ModuleRoute = RouteOptions & { readonly group?: string };

/**
 * A Job type as assembly sees it. The Job engine (packages/jobs, M1 step 4) defines the full type with params, result
 * and execution; it must stay assignable to this shape, which is what assembly validation reads.
 */
export interface ModuleJobType {
  /** `<module>.<name>`. */
  readonly type: string;
  readonly queue: string;
  /** `OBJECT_ACTION` types run only through their object's endpoint (a system schedule may not name one). */
  readonly kind?: string;
  /** Codes it may fail with; each must be registered. */
  readonly errors: readonly string[];
  /** Types an orchestrated type may submit as children (the queue dead-lock check walks them). */
  readonly childTypes?: readonly string[];
}

/** A queue, with DBOS's field names (ADR-0015 §3). */
export interface ModuleQueue {
  readonly name: string;
  readonly globalConcurrency?: number;
  readonly workerConcurrency?: number;
  readonly partitionConcurrency?: number;
  readonly rateLimit?: { readonly limitPerPeriod: number; readonly periodSec: number };
}

/** A system schedule synced into the schedules table at start-up (ADR-0017 §3). */
export interface ModuleSchedule {
  /** Unique within the module. */
  readonly key: string;
  readonly name: string;
  /** `PLATFORM`: one row with an empty game id; `GAME`: one row per game. */
  readonly scope: Scope;
  /** Five-field cron, minute resolution. */
  readonly cron: string;
  readonly timezone?: string;
  readonly job: { readonly type: string; readonly params: Readonly<Record<string, unknown>> };
}

/** One object holding a referenced id. */
export interface Holding {
  readonly id: string;
  readonly holder: ObjectRef;
}

/** Lists who holds objects of `kind` before they are deleted (batched: one call for all ids). */
export interface ReferenceChecker {
  readonly kind: ObjectKind;
  check(tx: Tx, ids: readonly string[]): Promise<readonly Holding[]>;
}

/** One deleted object as the unified trash lists it (ADR-0040 §2.8 `TrashEntry`). */
export interface TrashEntry {
  readonly kind: string;
  readonly id: string;
  readonly title: string;
  /** The item whose content is the thumbnail, null without one. */
  readonly thumbnail: { readonly item_id: string; readonly render_id?: string | undefined } | null;
  readonly deleted_at: Date;
  readonly deletion_generation: number;
  /** Judged by the kind with the same rules as `restore` and `purge` (AGENTS §3 #12). */
  readonly actions: { readonly restore: ActionState; readonly purge: ActionState };
}

/** What T1 hands each kind: the game, its filters and how many entries the merge needs from it. */
export interface TrashListQuery {
  readonly game_id: string;
  /** Title search (the kind decides which field), case-insensitive. */
  readonly q?: string;
  readonly deleted_at_from?: Date;
  readonly deleted_at_to?: Date;
  /** `-deleted_at` (newest first, the default) or `deleted_at`; ties by id in the same direction. */
  readonly order: "deleted_at" | "-deleted_at";
  /** The first `limit` entries in `order` (T1 asks each kind for `page × page_size`, ADR-0020 §2). */
  readonly limit: number;
}

/** One entry of a restore or purge batch as T2 / T3 hand it to its kind. */
export interface TrashTarget {
  readonly id: string;
  /** The generation the caller saw; a different current generation fails the entry (TRASH_GENERATION_MISMATCH). */
  readonly deletion_generation: number;
}

/** What restoring one entry gives back (ADR-0040 §1.5 `RestoreOutput`); null for kinds without an output. */
export interface TrashRestoreOutput {
  readonly cleared_cells: readonly { readonly slot_id: string; readonly cell_id: string; readonly item_id: string }[];
}

/**
 * One kind of object the unified trash lists, restores and purges (ADR-0020, ADR-0013 §3). A batch runs in one
 * transaction: kinds in `restoreAfter` order (purge the reverse), within a kind in the order `order` gives, each entry
 * in its own savepoint. `restore` and `purge` throw an AppError to fail their entry.
 */
export interface TrashKind {
  readonly kind: string;
  /** Kinds restored before this one in the same batch (purge runs the reverse order). */
  readonly restoreAfter: readonly string[];
  /** The deleted objects of the game matching the filters, at most `limit` in `order`, and how many match in all. */
  list(tx: Tx, query: TrashListQuery): Promise<{ readonly entries: readonly TrashEntry[]; readonly total: number }>;
  /**
   * The ids of one batch in the order to run them (restore: sources first; purge: derived first). Locks what the
   * batch touches in the platform lock order (ADR-0020 §3) before any entry runs; unknown ids are kept (they fail on
   * their own). The trash calls it for every kind in `restoreAfter` order whatever the action (the lock order: items
   * before album rows), and only then runs the entries (purges in the reverse kind order).
   */
  order(tx: Tx, gameId: string, ids: readonly string[], action: "RESTORE" | "PURGE"): Promise<readonly string[]>;
  restore(tx: Tx, gameId: string, target: TrashTarget): Promise<TrashRestoreOutput | null>;
  purge(tx: Tx, gameId: string, target: TrashTarget): Promise<void>;
}

export interface ConfigIssue {
  readonly title: string;
  readonly detail: string | null;
  readonly object: ObjectRef | null;
}

/**
 * Computes runtime configuration problems of one game on read (`GET /config-issues`, Y2). `code` is a registered error
 * code (checked at assembly); every issue it returns carries it.
 */
export interface ConfigChecker {
  readonly code: string;
  check(tx: Tx, gameId: string): Promise<readonly ConfigIssue[]>;
}

/**
 * A module's write contract for game upgrades (ADR-0043 §8): `create(gameId)` returns the object a game's `upgrade.run`
 * reaches as `ctx.<name>`. Every call of it runs in the module's own transaction and writes its own audit record
 * (`GAME_UPGRADE`, source `STARTUP`); the game gets no connection.
 */
export interface UpgradeContract {
  /** The key on the upgrade context (`albums`, `items`); unique. */
  readonly name: string;
  create(gameId: string): object;
}

/** What a module hands to the platform. Every field is optional; all values are immutable. */
export interface ModuleBuild<Service = unknown> {
  /** The module's service, given to the modules that depend on it. */
  readonly service?: Service;
  readonly routes?: readonly ModuleRoute[];
  readonly jobs?: readonly ModuleJobType[];
  readonly queues?: readonly ModuleQueue[];
  readonly schedules?: readonly ModuleSchedule[];
  readonly trashKinds?: readonly TrashKind[];
  readonly configCheckers?: readonly ConfigChecker[];
  /** What the module keeps per game, counted and removed when a game retires (ADR-0043 §8). */
  readonly gameData?: readonly GameData[];
  readonly upgradeContracts?: readonly UpgradeContract[];
}

/** The registry frozen after phase 1: game declarations and every error code. */
export interface FrozenRegistry {
  readonly games: readonly GameDeclaration[];
  game(id: string): GameDeclaration | undefined;
  readonly errors: ErrorRegistry;
}

/** What every process opens and hands to the host (ADR-0022): database, object storage, the audit port, the logger. */
export interface PlatformBase {
  readonly database: Database;
  readonly storage: ObjectStorage;
  readonly audit: Audit;
  readonly logger: Logger;
}

/**
 * Every holder of objects of a kind, from all registered reference checkers (ADR-0013 §2「装配前建、冻结后可调用」):
 * deletions call it instead of depending on the registering modules.
 */
export interface References {
  holders(tx: Tx, kind: ObjectKind, ids: readonly string[]): Promise<readonly Holding[]>;
}

/** The registered trash kinds (the trash module reads them). */
export interface TrashKinds {
  /** In registration order. */
  all(): readonly TrashKind[];
  /** The kind, or undefined when none is registered under that name. */
  get(kind: string): TrashKind | undefined;
}

/** The registered upgrade contracts (the games module builds the upgrade context from them). */
export interface UpgradeContracts {
  /** The contract registered under `name`, or undefined. */
  get(name: string): UpgradeContract | undefined;
}

/**
 * Platform services given to every module (Job submission is the `jobs` module's service). `references` and `trash`
 * are created before phase 2 and bound to what every module registered after it: a module keeps them while building
 * and calls them only at run time — any call before the host freezes them throws (a wiring error, never a business
 * one).
 */
export interface PlatformServices extends PlatformBase {
  readonly references: References;
  readonly trash: TrashKinds;
  readonly gameData: GameDataRegistry;
  readonly upgradeContracts: UpgradeContracts;
}

export interface ModuleBuildContext<Settings> {
  readonly registry: FrozenRegistry;
  readonly platform: PlatformServices;
  /** This module's parsed settings (`ERP4_<MODULE>_<KEY>`); undefined when it declares none. */
  readonly settings: Settings;
  /** The service of a module listed in `depends`, already built; any other name throws. */
  use<T>(module: string): T;
}

type SettingsOf<S> = S extends z.ZodObject ? z.output<S> : undefined;

export interface ModuleDeclaration<S extends z.ZodObject | undefined = z.ZodObject | undefined, Service = unknown> {
  /** Lower snake, unique (`items`, `albums`, `jobs`...). */
  readonly name: string;
  /** Modules whose services `build` uses; must match package.json (checked at assembly). */
  readonly depends: readonly string[];
  readonly settings?: S;
  readonly errors?: readonly ErrorDefinition[];
  /**
   * Reference checkers that need nothing but the transaction, declared statically (phase 1, ADR-0013 §2): deletions
   * reach them through `ctx.platform.references`.
   */
  readonly referenceCheckers?: readonly ReferenceChecker[];
  build(ctx: ModuleBuildContext<SettingsOf<S>>): ModuleBuild<Service>;
}

export type AnyModuleDeclaration = ModuleDeclaration<z.ZodObject | undefined, unknown>;

/** Declares a module; identity at runtime, kept for inference and a single place to read the shape. */
export function defineModule<S extends z.ZodObject | undefined = undefined, Service = unknown>(
  declaration: ModuleDeclaration<S, Service>,
): ModuleDeclaration<S, Service> {
  return declaration;
}
