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
import type { Page, PageQuery } from "../http/list.ts";
import type { Logger } from "../logging/logger.ts";
import type { ObjectKind, Scope } from "../shared/enums.ts";
import type { ObjectRef } from "../shared/schemas.ts";
import type { ObjectStorage } from "../storage/object-storage.ts";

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

export interface TrashEntry {
  readonly id: string;
  readonly kind: string;
  readonly name: string;
  readonly deleted_at: Date;
}

/** One kind of object the unified trash restores and purges (ADR-0020); restore order follows `restoreAfter`. */
export interface TrashKind {
  readonly kind: string;
  /** Kinds restored before this one in the same batch (purge runs the reverse order). */
  readonly restoreAfter: readonly string[];
  list(tx: Tx, gameId: string, page: PageQuery): Promise<Page<TrashEntry>>;
  restore(tx: Tx, id: string): Promise<void>;
  purge(tx: Tx, id: string): Promise<void>;
}

export interface ConfigIssue {
  readonly title: string;
  readonly detail: string | null;
  readonly object: ObjectRef | null;
}

/** Computes runtime configuration problems of one game on read (`GET /config-issues`). */
export interface ConfigChecker {
  readonly code: string;
  check(tx: Tx, gameId: string): Promise<readonly ConfigIssue[]>;
}

/** What a module hands to the platform. Every field is optional; all values are immutable. */
export interface ModuleBuild<Service = unknown> {
  /** The module's service, given to the modules that depend on it. */
  readonly service?: Service;
  readonly routes?: readonly ModuleRoute[];
  readonly jobs?: readonly ModuleJobType[];
  readonly queues?: readonly ModuleQueue[];
  readonly schedules?: readonly ModuleSchedule[];
  readonly referenceCheckers?: readonly ReferenceChecker[];
  readonly trashKinds?: readonly TrashKind[];
  readonly configCheckers?: readonly ConfigChecker[];
}

/** The registry frozen after phase 1: game declarations and every error code. */
export interface FrozenRegistry {
  readonly games: readonly GameDeclaration[];
  game(id: string): GameDeclaration | undefined;
  readonly errors: ErrorRegistry;
}

/** Platform services given to every module (Job submission is the `jobs` module's service). */
export interface PlatformServices {
  readonly database: Database;
  readonly storage: ObjectStorage;
  readonly audit: Audit;
  readonly logger: Logger;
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
  build(ctx: ModuleBuildContext<SettingsOf<S>>): ModuleBuild<Service>;
}

export type AnyModuleDeclaration = ModuleDeclaration<z.ZodObject | undefined, unknown>;

/** Declares a module; identity at runtime, kept for inference and a single place to read the shape. */
export function defineModule<S extends z.ZodObject | undefined = undefined, Service = unknown>(
  declaration: ModuleDeclaration<S, Service>,
): ModuleDeclaration<S, Service> {
  return declaration;
}
