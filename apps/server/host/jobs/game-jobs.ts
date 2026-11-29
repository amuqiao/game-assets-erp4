// Game Job declarations (ADR-0027) as engine types (ADR-0014 §2): the host adapts each declaration once, at assembly.
// Game code sees only `GameContext` / `OrchestrationContext` from the SDK; the engine's contexts stay inside the
// platform. Plain and composite types run here. Production and batch types are registered with their platform
// parameters and result shells, but executing them needs the `production` module (M2 step 3): until it is wired, an
// accepted production or batch Job fails with NOT_IMPLEMENTED instead of running anything.
import {
  type AnyJobType,
  DEFAULT_QUEUE,
  defineJob,
  type JobContext,
  type LeafContext,
  ORCHESTRATION_QUEUE,
  type OrchestrationContext,
} from "@erp4/jobs";
import { AppError } from "@erp4/platform";
import {
  type AnyJobDeclaration,
  type BatchJobDeclaration,
  type GameContext,
  type GameDeclaration,
  type OrchestrationContext as GameOrchestrationContext,
  isGameFailure,
  type ProductionJobDeclaration,
} from "@erp4/sdk";
import { BATCH_RESULT, PRODUCTION_RESULT, productionParams } from "./production-shapes.ts";

/** What both engine contexts offer game code (leaf and orchestration). */
type ComputingContext<P> = JobContext<P> & Pick<LeafContext<P>, "compute">;

function gameContext<P>(ctx: ComputingContext<P>): GameContext<P> {
  return {
    job_id: ctx.job_id,
    params: ctx.params,
    readInput: async (role) => {
      throw new Error(`readInput(${role}): input items need the production module (M2 step 3)`);
    },
    readEvidence: async (id) => {
      throw new Error(`readEvidence(${id}): evidence needs the images module (M4)`);
    },
    compute: (task, input) => ctx.compute(task, input),
    progress: (done, total) => ctx.progress(done, total),
    now: () => ctx.now(),
    seed: () => ctx.seed(),
    fail: (code, detail) => {
      throw new AppError(code, detail === undefined ? {} : { detail });
    },
    log: {
      info: (event, fields) => ctx.log.info({ event, ...fields }, event),
      warn: (event, fields) => ctx.log.warn({ event, ...fields }, event),
      error: (event, fields) => ctx.log.error({ event, ...fields }, event),
    },
  };
}

function orchestrationContext<P>(ctx: OrchestrationContext<P>): GameOrchestrationContext<P> {
  return {
    ...gameContext(ctx),
    step: (name, work) => ctx.step(name, () => work()),
    submitChild: (callKey, type, params, options) => ctx.submitChild(callKey, type, params, options),
    awaitChildren: (callKeys) => ctx.awaitChildren(callKeys),
  };
}

/** A `GameFailure` thrown by game code ends the Job with its declared code, like `ctx.fail`. */
async function asGameRun<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!isGameFailure(error)) throw error;
    throw new AppError(error.code, error.detail === undefined ? {} : { detail: error.detail });
  }
}

/** The fields every adapted type copies from its declaration. */
function common(declaration: AnyJobDeclaration) {
  return {
    type: declaration.type,
    title: declaration.title,
    description: declaration.description,
    visibility: declaration.visibility ?? "PUBLIC",
    ...(declaration.timeout_ms === undefined ? {} : { timeout_ms: declaration.timeout_ms }),
  } as const;
}

function notWired(type: string): never {
  throw new AppError("NOT_IMPLEMENTED", { detail: `${type}: production and batch types run from M2 step 3` });
}

/** Production and batch types: parameters and results as the platform publishes them, execution not wired yet. */
function pendingType(declaration: ProductionJobDeclaration | BatchJobDeclaration): AnyJobType {
  const errors = [...(declaration.errors ?? []), "NOT_IMPLEMENTED"];
  if (declaration.kind === "BATCH")
    return defineJob({
      ...common(declaration),
      kind: "BATCH",
      execution: "ORCHESTRATED",
      params: declaration.params,
      result: BATCH_RESULT,
      errors,
      queue: declaration.queue ?? ORCHESTRATION_QUEUE.name,
      childTypes: [declaration.entry_type],
      run: async () => notWired(declaration.type),
    });
  const shared = { ...common(declaration), kind: "PRODUCTION", params: productionParams(declaration), errors } as const;
  if (declaration.execution === "LEAF")
    return defineJob({
      ...shared,
      execution: "LEAF",
      result: PRODUCTION_RESULT,
      queue: declaration.queue ?? DEFAULT_QUEUE.name,
      ...(declaration.retry === undefined ? {} : { retry: declaration.retry }),
      execute: async () => notWired(declaration.type),
    });
  return defineJob({
    ...shared,
    execution: "ORCHESTRATED",
    result: PRODUCTION_RESULT,
    queue: declaration.queue ?? ORCHESTRATION_QUEUE.name,
    childTypes: declaration.child_types,
    run: async () => notWired(declaration.type),
  });
}

function adapt(declaration: AnyJobDeclaration): AnyJobType {
  if (declaration.kind === "PRODUCTION" || declaration.kind === "BATCH") return pendingType(declaration);
  const base = { ...common(declaration), kind: declaration.kind, result: declaration.result };
  const params = declaration.params;
  const errors = declaration.errors ?? [];
  if (declaration.execution === "LEAF") {
    const execute = declaration.execute;
    return defineJob({
      ...base,
      execution: "LEAF",
      params,
      errors,
      queue: declaration.queue ?? DEFAULT_QUEUE.name,
      ...(declaration.retry === undefined ? {} : { retry: declaration.retry }),
      execute: (ctx, p) => asGameRun(() => execute(gameContext(ctx), p)),
    });
  }
  const run = declaration.run;
  return defineJob({
    ...base,
    execution: "ORCHESTRATED",
    params,
    errors,
    queue: declaration.queue ?? ORCHESTRATION_QUEUE.name,
    childTypes: declaration.child_types,
    run: (ctx, p) => asGameRun(() => run(orchestrationContext(ctx), p)),
  });
}

/** Every game's Job types as engine types, in declaration order (assembly validated the declarations already). */
export function gameJobTypes(games: readonly GameDeclaration[]): AnyJobType[] {
  return games.flatMap((game) => game.jobs.map(adapt));
}
