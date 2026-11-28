// Game Job declarations (ADR-0027) as engine types (ADR-0014 §2): the host adapts each declaration once, at assembly.
// Game code sees only `GameContext`; the engine's context stays inside the platform. M1 runs plain leaf types; the
// other kinds need the platform modules that execute them (production, batch and composite types arrive with M2's
// `production` module), so assembly refuses them until then instead of accepting types nothing can run.
import { type AnyJobType, DEFAULT_QUEUE, defineJob, type LeafContext } from "@erp4/jobs";
import { AppError } from "@erp4/platform";
import { type AnyJobDeclaration, type GameContext, type GameDeclaration, isGameFailure } from "@erp4/sdk";
import { AssemblyError } from "../assembly/problems.ts";

function gameContext<P>(ctx: LeafContext<P>): GameContext<P> {
  return {
    job_id: ctx.job_id,
    params: ctx.params,
    readInput: async (role) => {
      throw new Error(`readInput(${role}): input items need the items module (M2)`);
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

/** A `GameFailure` thrown by game code ends the Job with its declared code, like `ctx.fail`. */
function asAppError(error: unknown): unknown {
  return isGameFailure(error)
    ? new AppError(error.code, error.detail === undefined ? {} : { detail: error.detail })
    : error;
}

function adapt(declaration: AnyJobDeclaration): AnyJobType | string {
  if (declaration.kind !== "PLAIN") return `kind ${declaration.kind} runs from M2 (production module)`;
  if (declaration.execution !== "LEAF") return "ORCHESTRATED plain types run from M2";
  const execute = declaration.execute;
  return defineJob({
    type: declaration.type,
    title: declaration.title,
    description: declaration.description,
    visibility: declaration.visibility ?? "PUBLIC",
    kind: "PLAIN",
    execution: "LEAF",
    params: declaration.params,
    result: declaration.result,
    errors: declaration.errors ?? [],
    queue: declaration.queue ?? DEFAULT_QUEUE.name,
    ...(declaration.timeout_ms === undefined ? {} : { timeout_ms: declaration.timeout_ms }),
    ...(declaration.retry === undefined ? {} : { retry: declaration.retry }),
    async execute(ctx, params) {
      try {
        return await execute(gameContext(ctx), params);
      } catch (error) {
        throw asAppError(error);
      }
    },
  });
}

/** Every game's Job types as engine types; throws `AssemblyError` listing each type the host cannot run yet. */
export function gameJobTypes(games: readonly GameDeclaration[]): AnyJobType[] {
  const types: AnyJobType[] = [];
  const problems: string[] = [];
  for (const game of games)
    for (const declaration of game.jobs) {
      const adapted = adapt(declaration);
      if (typeof adapted === "string") problems.push(`game ${game.id} job "${declaration.type}": ${adapted}`);
      else types.push(adapted);
    }
  if (problems.length > 0) throw new AssemblyError(problems);
  return types;
}
